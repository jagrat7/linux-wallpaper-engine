import { Effect, Layer, ManagedRuntime, type Context } from 'effect'
import { BackendService } from './services/backends/backend'
import { CompatibilityService } from './services/compatibility'
import { DatabaseService } from './services/database/database'
import { DisplayService } from './services/display'
import { InvalidationService } from './services/invalidation'
import { MakerService } from './services/maker/maker'
import { PlaylistService } from './services/playlists/playlist'
import { ProviderService } from './services/providers/provider'
import { RemoteService } from './services/remotes/remote'
import { RendererService } from './services/renderers/renderer'
import { RotationService } from './services/rotation/rotation'
import { SettingsService } from './services/settings'
import { StoreService } from './services/store'
import { SupervisorService } from './services/supervisor/supervisor'
import { SystemThemeService } from './services/system-theme/system-theme'
import { UpdaterService } from './services/updater'
import { EnvConfigLayer } from './utils/config'
import { AppLoggerLayer } from './utils/logger'

const Platform = Layer.mergeAll(AppLoggerLayer, EnvConfigLayer)

// Each tier needs only the tiers below it. A service layer is built once per
// runtime, however many layers above need it
const Base = Layer.mergeAll(StoreService.layer, InvalidationService.layer, DatabaseService.layer)

const Core = Layer.mergeAll(
  SettingsService.layer,
  BackendService.layer,
  RemoteService.layer,
  SystemThemeService.layer,
  UpdaterService.layer,
).pipe(Layer.provideMerge(Base))

const Library = Layer.mergeAll(
  DisplayService.layer,
  PlaylistService.layer,
  CompatibilityService.layer,
).pipe(Layer.provideMerge(Core))

const Screens = RotationService.layer.pipe(
  Layer.provideMerge(SupervisorService.layer),
  Layer.provideMerge(RendererService.layer),
  Layer.provideMerge(ProviderService.layer),
  Layer.provideMerge(MakerService.layer),
  Layer.provideMerge(Library),
)

const appLayer = (overrides: Layer.Layer<never>) =>
  Screens.pipe(Layer.provideMerge(Layer.merge(Platform, overrides)))

/** Every main-process service. Building it opens nothing slow: the database opens when main asks. */
export const AppLayer = appLayer(Layer.empty)

/** The services `AppLayer` provides. */
export type AppServices = Layer.Success<typeof AppLayer>

/** The one runtime main runs its services on: the RPC server, the tray and the app's own events. */
export type AppRuntime = ManagedRuntime.ManagedRuntime<AppServices, never>

/**
 * A fresh runtime with its own copy of every service, as main makes at launch and
 * each test makes. `overrides` replace what the services run with, such as
 * `TestClock.layer()` for a clock a test moves, or a `ConfigProvider` layer for
 * other environment variables.
 */
export const makeAppRuntime = (overrides: Layer.Layer<never> = Layer.empty): AppRuntime =>
  ManagedRuntime.make(appLayer(overrides))

/**
 * Service `tag` from `runtime`, for code that is not written in Effect, such as
 * Electron's event handlers. The first call builds every service, at once: no
 * layer waits on anything.
 */
export const serviceOf = <I extends AppServices, S>(
  runtime: AppRuntime,
  tag: Context.Key<I, S>,
): S => runtime.runSync(Effect.service(tag))
