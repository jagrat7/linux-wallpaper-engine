import { describe, it, expect } from 'vite-plus/test'
import { MessageChannel, type MessagePort } from 'node:worker_threads'
import { Effect, Exit, Layer, Schema, Stream } from 'effect'
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from 'effect/rpc'
import { Socket } from 'effect/socket'
import { portAsWebSocket } from '../../shared/rpc/port'
import { contract } from '../../shared/rpc/schema'
import { acceptingSocketServer } from './rpc'

class Refused extends Schema.TaggedError<Refused>()('Refused', { message: Schema.String }) {}

const TestRpcs = RpcGroup.make(
  Rpc.make('echo', { payload: { text: Schema.String }, success: Schema.String }),
  Rpc.make('entry', { success: contract<{ screen: string; playlist?: string }>() }),
  Rpc.make('refuse', { error: Refused }),
  Rpc.make('crash'),
  Rpc.make('count', { payload: { to: Schema.Number }, success: Schema.Number, stream: true }),
)

const TestHandlers = TestRpcs.toLayer({
  echo: ({ text }) => Effect.succeed(text),
  entry: () => Effect.succeed({ screen: 'eDP-1', playlist: undefined }),
  refuse: () => Effect.fail(new Refused({ message: 'Steam is not running' })),
  crash: () => Effect.die(new Error('handler threw')),
  count: ({ to }) => Stream.range(1, to),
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
