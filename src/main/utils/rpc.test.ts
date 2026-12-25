import fc from 'fast-check'
import { describe, it, expect } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { MessageChannel, type MessagePort } from 'node:worker_threads'
import { Effect, Exit, Layer, Schema, Stream } from 'effect'
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from 'effect/rpc'
import { Socket } from 'effect/socket'
import { portAsWebSocket } from '../../shared/rpc/port'
import { contract } from '../../shared/rpc/schema'
import { acceptingSocketServer } from './rpc'

class Refused extends Schema.TaggedError<Refused>()('Refused', { message: Schema.String }) {}

interface Entry {
  screen: string
  playlist?: string
  paused?: boolean
}

const TestRpcs = RpcGroup.make(
  Rpc.make('echo', { payload: { text: Schema.String }, success: Schema.String }),
  Rpc.make('entry', { success: contract<{ screen: string; playlist?: string }>() }),
  Rpc.make('refuse', { error: Refused }),
  Rpc.make('crash'),
  Rpc.make('count', { payload: { to: Schema.Number }, success: Schema.Number, stream: true }),
  Rpc.make('entryOf', {
    payload: {
      screen: Schema.String,
      playlist: Schema.optional(Schema.String),
      paused: Schema.optional(Schema.Boolean),
      undefinedKeys: Schema.Array(Schema.Literals(['playlist', 'paused'])),
    },
    success: contract<Entry>(),
  }),
  Rpc.make('refuseWith', { payload: { message: Schema.String }, error: Refused }),
)

const TestHandlers = TestRpcs.toLayer({
  echo: ({ text }) => Effect.succeed(text),
  entry: () => Effect.succeed({ screen: 'eDP-1', playlist: undefined }),
  refuse: () => Effect.fail(new Refused({ message: 'Steam is not running' })),
  crash: () => Effect.die(new Error('handler threw')),
  count: ({ to }) => Stream.range(1, to),
  // Builds the entry itself, with fields set to undefined, as main does
  entryOf: ({ undefinedKeys, ...value }) => {
    const entry: Entry = { ...value }
    for (const key of undefinedKeys) entry[key] = undefined
    return Effect.succeed(entry)
  },
  refuseWith: ({ message }) => Effect.fail(new Refused({ message })),
})

const nodePort = (port: MessagePort) =>
  portAsWebSocket({
    postMessage: (data) => port.postMessage(data),
    close: () => port.close(),
    listen(onMessage, onClose) {
      port.on('message', onMessage)
      port.on('close', onClose)
    },
  })

// One server and one client joined by a MessagePort, as main and the window are
const withClient = <A, E>(
  use: (
    client: RpcClient.RpcClient<RpcGroup.Rpcs<typeof TestRpcs>, unknown>,
  ) => Effect.Effect<A, E>,
) => {
  const sockets = acceptingSocketServer()
  const { port1, port2 } = new MessageChannel()
  sockets.accept(nodePort(port1))

  const server = RpcServer.layer(TestRpcs, { disableFatalDefects: true }).pipe(
    Layer.provide(TestHandlers),
    Layer.provide(RpcServer.layerProtocolSocketServer),
    Layer.provide(sockets.layer),
  )
  const client = RpcClient.layerProtocolSocket().pipe(
    Layer.provide(
      Layer.effect(Socket.Socket)(
        Socket.fromWebSocket(Effect.succeed(nodePort(port2)), { disableReconnects: true }),
      ),
    ),
  )

  return RpcClient.make(TestRpcs).pipe(
    Effect.flatMap(use),
    Effect.scoped,
    Effect.provide(Layer.merge(server, client)),
    Effect.provide(RpcSerialization.layerJson),
    Effect.ensuring(Effect.sync(() => port2.close())),
    Effect.runPromiseExit,
  )
}

describe('RPC over a MessagePort', () => {
  it('answers a call', async () => {
    const exit = await withClient((client) => client.echo({ text: 'hello' }))
    expect(exit).toEqual(Exit.succeed('hello'))
  })

  it('drops fields set to undefined from a contract output, as JSON does', async () => {
    const exit = await withClient((client) => client.entry())
    expect(exit).toEqual(Exit.succeed({ screen: 'eDP-1' }))
  })

  it('returns a typed failure as that error', async () => {
    const exit = await withClient((client) => Effect.flip(client.refuse()))
    const error = Exit.isSuccess(exit) ? exit.value : undefined
    expect(error).toBeInstanceOf(Refused)
    expect(error).toMatchObject({ message: 'Steam is not running' })
  })

  it('fails only the call whose handler dies', async () => {
    const exit = await withClient((client) =>
      Effect.gen(function* () {
        const crashed = yield* Effect.exit(client.crash())
        const after = yield* client.echo({ text: 'still up' })
        return { crashed: Exit.isFailure(crashed), after }
      }),
    )
    expect(exit).toEqual(Exit.succeed({ crashed: true, after: 'still up' }))
  })

  it('streams every element', async () => {
    const exit = await withClient((client) => Stream.runCollect(client.count({ to: 3 })))
    expect(Exit.isSuccess(exit) && [...exit.value]).toEqual([1, 2, 3])
  })
})

/** A step of a session: one of the calls a window makes, with what it must get back. */
const call = fc.oneof(
  fc.string({ unit: 'grapheme' }).map((text) => ({ kind: 'echo' as const, text })),
  fc
    .record({
      screen: fc.string({ unit: 'grapheme', maxLength: 8 }),
      playlist: fc.option(fc.string({ maxLength: 8 }), { nil: undefined }),
      paused: fc.option(fc.boolean(), { nil: undefined }),
    })
    .map((entry) => ({ kind: 'entry' as const, entry })),
  fc.string({ maxLength: 12 }).map((message) => ({ kind: 'refuse' as const, message })),
  fc.constant({ kind: 'crash' as const }),
  fc.nat(12).map((to) => ({ kind: 'count' as const, to })),
)

describe('RPC sessions over a MessagePort', () => {
  it('answers every call in a session as its handler did, and one dying handler fails only its call', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(call, { minLength: 1, maxLength: 8 }), async (calls) => {
        const exit = await withClient((client) =>
          Effect.forEach(calls, (step): Effect.Effect<unknown, unknown> => {
            switch (step.kind) {
              case 'echo':
                return client.echo({ text: step.text })
              case 'entry': {
                const undefinedKeys = (['playlist', 'paused'] as const).filter(
                  (key) => step.entry[key] === undefined,
                )
                return client.entryOf({ ...step.entry, undefinedKeys })
              }
              case 'refuse':
                return Effect.flip(client.refuseWith({ message: step.message })).pipe(
                  Effect.map((error) => ({
                    refused: error instanceof Refused,
                    message: error instanceof Refused ? error.message : String(error),
                  })),
                )
              case 'crash':
                return Effect.exit(client.crash()).pipe(
                  Effect.map((result) => ({ crashed: Exit.isFailure(result) })),
                )
              default:
                return Stream.runCollect(client.count({ to: step.to })).pipe(
                  Effect.map((all) => [...all]),
                )
            }
          }),
        )
        expect(exit).toEqual(
          Exit.succeed(
            calls.map((step) => {
              switch (step.kind) {
                case 'echo':
                  return step.text
                case 'entry':
                  // Fields set to undefined are dropped, as JSON does
                  return JSON.parse(JSON.stringify(step.entry))
                case 'refuse':
                  return { refused: true, message: step.message }
                case 'crash':
                  return { crashed: true }
                default:
                  return Array.from({ length: step.to }, (_, index) => index + 1)
              }
            }),
          ),
        )
      }),
      params(25),
    )
  })
})
