import { Effect, Layer, Queue } from 'effect'
import { NetAddress } from 'effect/net'
import { Socket, SocketServer } from 'effect/socket'

/**
 * A `SocketServer` whose sockets are the open connections handed to `accept`:
 * a window's MessagePort or a dev browser tab's WebSocket (ADR 0007). Each one
 * is a client of the RPC server until it closes. A connection handed over
 * before the layer is built waits for it.
 */
export function acceptingSocketServer() {
  const waiting: Socket.WebSocketLike[] = []
  let connections: Queue.Queue<Socket.WebSocketLike> | null = null

  const layer = Layer.effect(SocketServer.SocketServer)(
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<Socket.WebSocketLike>()
      Queue.offerAllUnsafe(queue, waiting.splice(0))
      connections = queue
      return SocketServer.SocketServer.of({
        address: NetAddress.unixPathAddress('linux-wallpaper-engine'),
        run: (handler) =>
          Queue.take(queue).pipe(
            Effect.flatMap((connection) =>
              Socket.fromWebSocket(Effect.succeed(connection), { disableReconnects: true }),
            ),
            Effect.flatMap((socket) => Effect.forkChild(Effect.scoped(handler(socket)))),
            Effect.forever,
          ),
      })
    }),
  )

  return {
    layer,
    accept: (connection: Socket.WebSocketLike) => {
      if (connections === null) waiting.push(connection)
      else Queue.offerUnsafe(connections, connection)
    },
  }
}
