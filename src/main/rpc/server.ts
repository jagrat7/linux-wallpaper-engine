import { Effect, Layer, Queue } from 'effect'
import { RpcSerialization, RpcServer } from 'effect/rpc'
import { NetAddress } from 'effect/net'
import { Socket, SocketServer } from 'effect/socket'
import { AppRpcs, HealthRpcs } from '../../shared/rpc'
import { AppInfoHandlers } from './routes/app'
import { DisplayHandlers } from './routes/display'
import { InvalidationHandlers } from './routes/invalidation'
import { PlaylistHandlers } from './routes/playlist'
import { SettingsHandlers } from './routes/settings'
import { WallpaperHandlers } from './routes/wallpaper'
import { WindowHandlers } from './routes/window'
import { WorkshopHandlers } from './routes/workshop'

const HealthHandlers = HealthRpcs.toLayer({
  health: () => Effect.succeed({ status: 'ok' }),
})

/** Every handler in `AppRpcs`. The socket server and in-process clients (tests, the CLI) both use it. */
export const AppHandlers = Layer.mergeAll(
  HealthHandlers,
  AppInfoHandlers,
  DisplayHandlers,
  InvalidationHandlers,
  PlaylistHandlers,
  SettingsHandlers,
  WallpaperHandlers,
  WindowHandlers,
  WorkshopHandlers,
)

const connections = Effect.runSync(Queue.unbounded<Socket.WebSocketLike>())

/**
 * Hands one open connection to the RPC server: a window's MessagePort or a dev
 * browser tab's WebSocket. The connection is one client until it closes.
 */
export const acceptSocket = (connection: Socket.WebSocketLike) => {
  Queue.offerUnsafe(connections, connection)
}

// A SocketServer whose sockets are whatever acceptSocket was given
const AcceptedSockets = Layer.succeed(SocketServer.SocketServer)({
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

const RpcServerLive = RpcServer.layer(AppRpcs, { disableFatalDefects: true }).pipe(
  Layer.provide(AppHandlers),
  Layer.provide(RpcServer.layerProtocolSocketServer),
  Layer.provide(AcceptedSockets),
  Layer.provide(RpcSerialization.layerJson),
)

/** Starts the one RPC server; connections handed to `acceptSocket` before this wait for it. */
export const startRpcServer = () => Effect.runFork(Layer.launch(RpcServerLive))
