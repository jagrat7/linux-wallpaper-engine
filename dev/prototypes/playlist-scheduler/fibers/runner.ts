/**
 * Candidate 3: plain Effect. One fiber per screen in a `FiberMap`, `Effect.sleep`
 * until the deadline saved in `playlist_sessions`, and the same compare-and-set
 * SQL as the other candidates. Replacing a screen's fiber interrupts its pending
 * sleep at once. Only stable Effect modules are used.
 */
import { Clock, Effect, FiberMap, Queue } from 'effect'
import { layer } from '../../../../src/main/services/database/database'
import { emit, onCommand, parseArgs, type Command } from '../shared/io'
import { isStale, planRecovery, type Intent } from '../shared/playlist'
import { SCHEDULER_MIGRATIONS } from '../shared/schema'
import {
  beginSwitch,
  currentIntent,
  finishSwitch,
  loadSessions,
  pauseSession,
  resumeSession,
  stopSession,
  type Move,
} from '../shared/store'
import { makeFakeSupervisor } from '../shared/supervisor'

const args = parseArgs()
const supervisor = makeFakeSupervisor({ run: args.run, applyMs: args.applyMs })
const call = <A>(f: () => Promise<A>) => Effect.promise(f)

type Step =
  | { kind: 'apply'; intent: Intent }
  | { kind: 'wait'; revision: number; dueAt: number }
  | { kind: 'restore'; intent: Intent; paused: boolean; dueAt: number }

/** Runs one screen's rotation from `step` until its work turns stale or the fiber is replaced. */
const runSession = (screen: string, first: Step) =>
  Effect.gen(function* () {
    let step = first
    while (true) {
      switch (step.kind) {
        case 'apply': {
          const { intent } = step
          yield* call(() => supervisor.show(screen, intent.wallpaperId))
          const done = yield* finishSwitch(intent)
          if (isStale(done)) return
          step = { kind: 'wait', revision: intent.revision, dueAt: done.dueAt }
          break
        }
        case 'wait': {
          const now = yield* Clock.currentTimeMillis
          yield* Effect.sleep(Math.max(0, step.dueAt - now))
          const next = yield* beginSwitch(screen, {
            kind: 'step',
            by: 1,
            expectedRevision: step.revision,
          })
          if (isStale(next)) return
          step = { kind: 'apply', intent: next }
          break
        }
        case 'restore': {
          const { intent, paused, dueAt } = step
          yield* call(() => supervisor.show(screen, intent.wallpaperId, { paused }))
          if (paused) return
          step = { kind: 'wait', revision: intent.revision, dueAt }
          break
        }
      }
    }
  })

const program = Effect.gen(function* () {
  const sessions = yield* FiberMap.make<string>()
  const runFrom = (screen: string, step: Step) =>
    FiberMap.run(sessions, screen, runSession(screen, step))

  // Boot: kill leftovers, then pick each session up from its saved row.
  const now = yield* Clock.currentTimeMillis
  for (const session of yield* loadSessions) {
    const recovery = planRecovery(session, now)
    emit('recover', { screen: session.screen, phase: session.phase, recovery })
    yield* call(() => supervisor.clear(session.screen))
    const intent = currentIntent(session)
    switch (recovery.kind) {
      case 'reapply':
        yield* runFrom(session.screen, { kind: 'apply', intent })
        break
      case 'restore-and-wait':
        yield* runFrom(session.screen, {
          kind: 'restore',
          intent,
          paused: false,
          dueAt: session.dueAt!,
        })
        break
      case 'switch-now':
        yield* runFrom(session.screen, { kind: 'wait', revision: session.revision, dueAt: now })
        break
      case 'restore-paused':
        yield* runFrom(session.screen, { kind: 'restore', intent, paused: true, dueAt: now })
        break
    }
  }
  emit('ready', { candidate: 'fibers' })

  // Commands run one at a time. Each writes its row first, then replaces the screen's fiber.
  const commands = yield* Queue.unbounded<Command>()
  onCommand((command) => Queue.offerUnsafe(commands, command))
  const userSwitch = (screen: string, move: Move) =>
    Effect.gen(function* () {
      const intent = yield* beginSwitch(screen, move)
      if (!isStale(intent)) yield* runFrom(screen, { kind: 'apply', intent })
    })
  while (true) {
    const command = yield* Queue.take(commands)
    const { screen } = command
    switch (command.cmd) {
      case 'start':
        yield* userSwitch(screen, { kind: 'start', playlistId: command.playlistId })
        break
      case 'next':
        yield* userSwitch(screen, { kind: 'step', by: 1 })
        break
      case 'previous':
        yield* userSwitch(screen, { kind: 'step', by: -1 })
        break
      case 'pause': {
        const paused = yield* pauseSession(screen)
        if ('busy' in paused) break
        yield* FiberMap.remove(sessions, screen)
        yield* call(() => supervisor.pause(screen))
        break
      }
      case 'resume': {
        const resumed = yield* resumeSession(screen)
        if ('busy' in resumed) break
        yield* call(() => supervisor.resume(screen))
        yield* runFrom(screen, { kind: 'wait', revision: resumed.revision, dueAt: resumed.dueAt })
        break
      }
      case 'stop':
        yield* FiberMap.remove(sessions, screen)
        yield* stopSession(screen)
        yield* call(() => supervisor.stop(screen))
        break
    }
  }
})

Effect.runFork(
  program.pipe(
    Effect.scoped,
    Effect.provide(layer({ filename: args.db, migrations: SCHEDULER_MIGRATIONS })),
    Effect.catchCause((cause) => Effect.sync(() => emit('failed', { cause: String(cause) }))),
  ),
)
