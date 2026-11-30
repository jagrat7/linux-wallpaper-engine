import { Effect, Layer } from 'effect'
import { RpcSerialization, RpcServer } from 'effect/rpc'
import { acceptingSocketServer } from '../utils/rpc'
import { AppRpcs, HealthRpcs } from '../../shared/rpc'
import { AppInfoHandlers } from './routes/app'
import { DisplayHandlers } from './routes/display'
import { InvalidationHandlers } from './routes/invalidation'
import { PlaylistHandlers } from './routes/playlist'
import { RemoteHandlers } from './routes/remote'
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
  RemoteHandlers,
  SettingsHandlers,
  WallpaperHandlers,
  WindowHandlers,
  WorkshopHandlers,
)

const sockets = acceptingSocketServer()

/**
 * Hands one open connection to the RPC server: a window's MessagePort or a dev
 * browser tab's WebSocket. The connection is one client until it closes.
 */
export const acceptSocket = sockets.accept

const RpcServerLive = RpcServer.layer(AppRpcs, { disableFatalDefects: true }).pipe(
  Layer.provide(AppHandlers),
  Layer.provide(RpcServer.layerProtocolSocketServer),
  Layer.provide(sockets.layer),
  Layer.provide(RpcSerialization.layerJson),
)

/** Starts the one RPC server; connections handed to `acceptSocket` before this wait for it. */
export const startRpcServer = () => Effect.runFork(Layer.launch(RpcServerLive))
