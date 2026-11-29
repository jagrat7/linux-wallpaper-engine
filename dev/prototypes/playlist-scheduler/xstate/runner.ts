/**
 * Candidate 1: XState + our own persistence in SQLite.
 *
 * One actor per screen. The actor holds the control logic only; the saved row in
 * `playlist_sessions` is the source of truth, and every boot builds the actor
 * from that row (initial state `recovering`) instead of restoring an XState
 * snapshot, because a restored snapshot loses `after` timers and invoked promises
 * (see naive-restore.ts and results/xstate/naive-restore.txt).
 */
import { assign, createActor, fromPromise, setup, type ActorRefFrom } from 'xstate'
import { openDatabase } from '../../../../src/main/services/database/database'
import { emit, onCommand, parseArgs, type Command } from '../shared/io'
import { isStale, planRecovery, type Intent, type Recovery, type Session } from '../shared/playlist'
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
const db = await openDatabase({ filename: args.db, migrations: SCHEDULER_MIGRATIONS })
const supervisor = makeFakeSupervisor({ run: args.run, applyMs: args.applyMs })

interface Context {
  screen: string
  revision: number
  dueAt: number
  intent?: Intent
  session?: Session
  recovery?: Recovery
  move?: Move
}

type Event =
  | { type: 'NEXT' }
  | { type: 'PREVIOUS' }
  | { type: 'START'; playlistId: string }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'STOP' }

const machine = setup({
  types: { context: {} as Context, input: {} as Context, events: {} as Event },
  actors: {
    begin: fromPromise(({ input }: { input: { screen: string; move: Move } }) =>
      db.run(beginSwitch(input.screen, input.move)),
    ),
    apply: fromPromise(async ({ input }: { input: Intent }) => {
      await supervisor.show(input.screen, input.wallpaperId)
      return db.run(finishSwitch(input))
    }),
    restore: fromPromise(({ input }: { input: { intent: Intent; paused: boolean } }) =>
      supervisor.show(input.intent.screen, input.intent.wallpaperId, { paused: input.paused }),
    ),
    pause: fromPromise(async ({ input }: { input: { screen: string } }) => {
      const result = await db.run(pauseSession(input.screen))
      if (!('busy' in result)) await supervisor.pause(input.screen)
      return result
    }),
    resume: fromPromise(async ({ input }: { input: { screen: string } }) => {
      const result = await db.run(resumeSession(input.screen))
      if (!('busy' in result)) await supervisor.resume(input.screen)
      return result
    }),
    stop: fromPromise(async ({ input }: { input: { screen: string } }) => {
      await db.run(stopSession(input.screen))
      await supervisor.stop(input.screen)
    }),
  },
  delays: {
    untilDue: ({ context }) => Math.max(0, context.dueAt - Date.now()),
  },
}).createMachine({
  id: 'playlistSession',
  context: ({ input }) => input,
  initial: 'recovering',
  on: {
    NEXT: { target: '.beginning', actions: assign({ move: { kind: 'step', by: 1 } }) },
    PREVIOUS: { target: '.beginning', actions: assign({ move: { kind: 'step', by: -1 } }) },
    START: {
      target: '.beginning',
      actions: assign({ move: ({ event }) => ({ kind: 'start', playlistId: event.playlistId }) }),
    },
    STOP: '.stopping',
  },
  states: {
    recovering: {
      always: [
        {
          guard: ({ context }) => context.recovery?.kind === 'reapply',
          target: 'applying',
          actions: assign({ intent: ({ context }) => currentIntent(context.session!) }),
        },
        {
          guard: ({ context }) => context.recovery?.kind === 'restore-and-wait',
          target: 'restoring',
        },
        {
          guard: ({ context }) => context.recovery?.kind === 'switch-now',
          target: 'beginning',
          actions: assign({
            move: ({ context }) => ({ kind: 'step', by: 1, expectedRevision: context.revision }),
          }),
        },
        {
          guard: ({ context }) => context.recovery?.kind === 'restore-paused',
          target: 'restoringPaused',
        },
        { target: 'beginning' },
      ],
    },
    beginning: {
      invoke: {
        src: 'begin',
        input: ({ context }) => ({ screen: context.screen, move: context.move! }),
        onDone: [
          { guard: ({ event }) => isStale(event.output), target: 'idle' },
          {
            target: 'applying',
            actions: assign({
              intent: ({ event }) => event.output as Intent,
              revision: ({ event }) => (event.output as Intent).revision,
            }),
          },
        ],
        onError: 'failed',
      },
    },
    applying: {
      invoke: {
        src: 'apply',
        input: ({ context }) => context.intent!,
        onDone: [
          { guard: ({ event }) => isStale(event.output), target: 'idle' },
          {
            target: 'waiting',
            actions: assign({ dueAt: ({ event }) => (event.output as { dueAt: number }).dueAt }),
          },
        ],
        onError: 'failed',
      },
    },
    restoring: {
      invoke: {
        src: 'restore',
        input: ({ context }) => ({ intent: currentIntent(context.session!), paused: false }),
        onDone: 'waiting',
        onError: 'failed',
      },
    },
    restoringPaused: {
      invoke: {
        src: 'restore',
        input: ({ context }) => ({ intent: currentIntent(context.session!), paused: true }),
        onDone: 'paused',
        onError: 'failed',
      },
    },
    waiting: {
      after: {
        untilDue: {
          target: 'beginning',
          actions: assign({
            move: ({ context }) => ({ kind: 'step', by: 1, expectedRevision: context.revision }),
          }),
        },
      },
      on: { PAUSE: 'pausing' },
    },
    pausing: {
      invoke: {
        src: 'pause',
        input: ({ context }) => ({ screen: context.screen }),
        onDone: [
          { guard: ({ event }) => 'busy' in event.output, target: 'waiting' },
          {
            target: 'paused',
            actions: assign({
              revision: ({ event }) => (event.output as { revision: number }).revision,
            }),
          },
        ],
        onError: 'failed',
      },
    },
    paused: { on: { RESUME: 'resuming' } },
    resuming: {
      invoke: {
        src: 'resume',
        input: ({ context }) => ({ screen: context.screen }),
        onDone: [
          { guard: ({ event }) => 'busy' in event.output, target: 'paused' },
          {
            target: 'waiting',
            actions: assign({
              revision: ({ event }) => (event.output as { revision: number }).revision,
              dueAt: ({ event }) => (event.output as { dueAt: number }).dueAt,
            }),
          },
        ],
        onError: 'failed',
      },
    },
    stopping: {
      invoke: {
        src: 'stop',
        input: ({ context }) => ({ screen: context.screen }),
        onDone: 'stopped',
      },
    },
    idle: {},
    failed: {
      entry: ({ event }) => emit('failed', { error: String((event as { error?: unknown }).error) }),
    },
    stopped: { type: 'final' },
  },
})

const actors = new Map<string, ActorRefFrom<typeof machine>>()

function spawnActor(input: Context) {
  const actor = createActor(machine, { input })
  actor.subscribe((snapshot) => emit('state', { screen: input.screen, value: snapshot.value }))
  actors.set(input.screen, actor)
  actor.start()
  return actor
}

// Boot: kill leftovers, then build each actor from its saved row.
const now = Date.now()
for (const session of await db.run(loadSessions)) {
  const recovery = planRecovery(session, now)
  emit('recover', { screen: session.screen, phase: session.phase, recovery })
  await supervisor.clear(session.screen)
  spawnActor({
    screen: session.screen,
    revision: session.revision,
    dueAt: session.dueAt ?? now,
    session,
    recovery,
  })
}
emit('ready', { candidate: 'xstate' })

onCommand((command: Command) => {
  const actor = actors.get(command.screen)
  if (command.cmd === 'start') {
    if (actor) actor.send({ type: 'START', playlistId: command.playlistId })
    else
      spawnActor({
        screen: command.screen,
        revision: 0,
        dueAt: 0,
        move: { kind: 'start', playlistId: command.playlistId },
      })
    return
  }
  const type = (
    { next: 'NEXT', previous: 'PREVIOUS', pause: 'PAUSE', resume: 'RESUME', stop: 'STOP' } as const
  )[command.cmd]
  actor?.send({ type })
})
