/**
 * Candidate 2: Effect workflows with a durable clock.
 *
 * `effect/workflow` and `effect/cluster` ship inside `effect` 4.1.7 (no separate
 * `@effect/workflow` or `@effect/cluster` packages), all marked `@stability unstable`.
 * `SingleRunner` keeps the cluster's mailbox in our SQLite file; `ClusterWorkflowEngine`
 * turns `DurableClock.sleep` into a saved message with a `deliver_at` time.
 *
 * One `PlaylistStep` execution per switch, keyed by screen and revision: apply the
 * saved switch, sleep durably until it is due, save the next switch (compare and set
 * on revision), then start the next step. The same `playlist_sessions` row as the
 * other candidates decides what is stale and what a screen shows after a crash.
 */
import { Clock, Duration, Effect, Layer, ManagedRuntime, Queue, References, Schema } from 'effect'
import { ClusterSchema, ClusterWorkflowEngine, SingleRunner } from 'effect/cluster'
import { Digest } from 'effect/crypto'
import { Activity, DurableClock, Workflow } from 'effect/workflow'
import { layer as databaseLayer } from '../../../../src/main/services/database/database'
import { emit, onCommand, parseArgs, type Command } from '../shared/io'
import { isStale, planRecovery } from '../shared/playlist'
import { SCHEDULER_MIGRATIONS } from '../shared/schema'
import {
  beginSwitch,
  currentIntent,
  finishSwitch,
  loadSession,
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
const POLL_MS = Number(process.env.PROTO_POLL_MS ?? 500)

const PlaylistStep = Workflow.make('PlaylistStep', {
  payload: {
    screen: Schema.String,
    revision: Schema.Number,
    /** Set when resuming: skip the apply and wait until this time. */
    dueAt: Schema.NullOr(Schema.Number),
  },
  idempotencyKey: ({ screen, revision }) => `${screen}/${revision}`,
})

const PlaylistStepLive = PlaylistStep.toLayer(({ screen, revision, dueAt }, executionId) =>
  Effect.gen(function* () {
    emit('workflow-run', { screen, revision, executionId })
    let due = dueAt
    if (due === null) {
      due = yield* Activity.make({
        name: 'apply',
        success: Schema.NullOr(Schema.Number),
        execute: Effect.gen(function* () {
          const session = yield* loadSession(screen)
          if (!session || session.revision !== revision) {
            emit('stale', { screen, at: 'apply', revision, current: session?.revision ?? null })
            return null
          }
          // Our row and the engine's journal commit separately. A kill between the
          // two reruns this activity after the switch already finished, so finding
          // our own revision already `waiting` means done: return its deadline.
          if (session.phase === 'waiting') {
            emit('activity-replayed', { screen, activity: 'apply', revision })
            return session.dueAt
          }
          if (session.phase !== 'applying') return null
          const intent = currentIntent(session)
          yield* call(() => supervisor.show(screen, intent.wallpaperId))
          const done = yield* finishSwitch(intent)
          return isStale(done) ? null : done.dueAt
        }).pipe(Effect.orDie),
      })
      if (due === null) return
    }
    const until = due
    const waitMs = yield* Activity.make({
      name: 'wait-ms',
      success: Schema.Number,
      execute: Effect.map(Clock.currentTimeMillis, (now) => Math.max(1, until - now)),
    })
    yield* DurableClock.sleep({
      name: 'until-due',
      duration: Duration.millis(waitMs),
      inMemoryThreshold: Duration.zero,
    })
    emit('clock-fired', { screen, revision, late: Date.now() - until })
    // Pure SQL, so it commits in the same transaction as the engine's reply:
    // a kill can never leave the next switch saved but not journaled.
    const next = yield* Activity.make({
      name: 'begin-next',
      success: Schema.NullOr(Schema.Number),
      execute: Effect.map(
        beginSwitch(screen, { kind: 'step', by: 1, expectedRevision: revision }),
        (result) => (isStale(result) ? null : result.revision),
      ).pipe(Effect.orDie),
    }).annotate(ClusterSchema.WithTransaction, true)
    if (next === null) return
    yield* PlaylistStep.execute({ screen, revision: next, dueAt: null }, { discard: true })
  }),
)

const Database = databaseLayer({ filename: args.db, migrations: SCHEDULER_MIGRATIONS })

const Cluster = SingleRunner.layer({
  runnerStorage: process.env.PROTO_RUNNER_STORAGE === 'sql' ? 'sql' : 'memory',
  shardingConfig: { entityMessagePollInterval: Duration.millis(POLL_MS) },
})

const Engine = PlaylistStepLive.pipe(
  Layer.provideMerge(ClusterWorkflowEngine.layer),
  Layer.provideMerge(Cluster),
  Layer.provide(Digest.layerWebCrypto),
  Layer.provide(
    process.env.PROTO_DEBUG ? Layer.succeed(References.MinimumLogLevel, 'Debug') : Layer.empty,
  ),
)

// Phase 1, database only: kill leftovers and put back what each screen showed.
// This must finish before the engine's layer is built, because the engine resumes
// saved executions at once and a later `clear` would kill what they just started.
const database = ManagedRuntime.make(Database)
const now = Date.now()
const sessions = await database.runPromise(loadSessions)
for (const session of sessions) {
  const recovery = planRecovery(session, now)
  emit('recover', { screen: session.screen, phase: session.phase, recovery })
  await supervisor.clear(session.screen)
  if (recovery.kind === 'restore-and-wait' || recovery.kind === 'restore-paused')
    await supervisor.show(session.screen, currentIntent(session).wallpaperId, {
      paused: recovery.kind === 'restore-paused',
    })
}

// Phase 2: the engine, on the same SQL client.
const runtime = ManagedRuntime.make(
  Engine.pipe(Layer.provideMerge(Layer.succeedContext(await database.context()))),
)
const run = <A, E>(
  effect: Effect.Effect<A, E, Layer.Success<typeof Engine> | Layer.Success<typeof Database>>,
) => runtime.runPromise(effect as Effect.Effect<A, E, never>)
// A ManagedRuntime builds its layer on first use; build it now so saved executions resume.
await runtime.runPromise(Effect.void)

for (const session of sessions) {
  // A switch saved but never started as an execution (killed between the two) is
  // started now; the idempotency key makes this a no-op when it already exists.
  if (session.phase === 'applying')
    await run(
      PlaylistStep.execute(
        { screen: session.screen, revision: session.revision, dueAt: null },
        { discard: true },
      ),
    )
}
emit('ready', { candidate: 'workflow', pollMs: POLL_MS })

/** Interrupt the execution that owned `revision`, so its pending clock does not linger. */
const cancel = (screen: string, revision: number | undefined) =>
  revision === undefined
    ? Effect.void
    : Effect.flatMap(PlaylistStep.executionId({ screen, revision, dueAt: null }), (id) =>
        PlaylistStep.interrupt(id),
      )

const userSwitch = (screen: string, move: Move) =>
  Effect.gen(function* () {
    const before = yield* loadSession(screen)
    const intent = yield* beginSwitch(screen, move)
    if (isStale(intent)) return
    yield* PlaylistStep.execute(
      { screen, revision: intent.revision, dueAt: null },
      { discard: true },
    )
    yield* cancel(screen, before?.revision)
  })

const commands = Effect.runSync(Queue.unbounded<Command>())
onCommand((command) => Queue.offerUnsafe(commands, command))
while (true) {
  const command = await Effect.runPromise(Queue.take(commands))
  const { screen } = command
  switch (command.cmd) {
    case 'start':
      await run(userSwitch(screen, { kind: 'start', playlistId: command.playlistId }))
      break
    case 'next':
      await run(userSwitch(screen, { kind: 'step', by: 1 }))
      break
    case 'previous':
      await run(userSwitch(screen, { kind: 'step', by: -1 }))
      break
    case 'pause': {
      const before = await run(loadSession(screen))
      const paused = await run(pauseSession(screen))
      if ('busy' in paused) break
      await supervisor.pause(screen)
      await run(cancel(screen, before?.revision))
      break
    }
    case 'resume': {
      const resumed = await run(resumeSession(screen))
      if ('busy' in resumed) break
      await supervisor.resume(screen)
      await run(
        PlaylistStep.execute(
          { screen, revision: resumed.revision, dueAt: resumed.dueAt },
          { discard: true },
        ),
      )
      break
    }
    case 'stop': {
      const before = await run(loadSession(screen))
      await run(stopSession(screen))
      await supervisor.stop(screen)
      await run(cancel(screen, before?.revision))
      break
    }
  }
}
