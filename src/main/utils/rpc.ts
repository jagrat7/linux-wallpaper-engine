import { Effect, Layer, Queue } from 'effect'
import { NetAddress } from 'effect/net'
import { Socket, SocketServer } from 'effect/socket'

/**
 * A `SocketServer` whose sockets are the open connections handed to `accept`:
 * a window's MessagePort or a dev browser tab's WebSocket (ADR 0007). Each one
 * is a client of the RPC server until it closes.
 */
export function acceptingSocketServer() {
  const connections = Effect.runSync(Queue.unbounded<Socket.WebSocketLike>())

  const layer = Layer.succeed(SocketServer.SocketServer)({
    address: NetAddress.unixPathAddress('linux-wallpaper-engine'),
    run: (handler) =>
      Queue.take(connections).pipe(
        Effect.flatMap((connection) =>
          Socket.fromWebSocket(Effect.succeed(connection), { disableReconnects: true }),
        ),
        Effect.flatMap((socket) => Effect.forkChild(Effect.scoped(handler(socket)))),
        Effect.forever,
      ),
  })

  return {
    layer,
    accept: (connection: Socket.WebSocketLike) => {
      Queue.offerUnsafe(connections, connection)
    },
  }
}
