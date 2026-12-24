import { Config, ConfigProvider, Effect, type Option } from 'effect'
import { DEV_TARGETS, type DevTarget } from '@wallpaperx/contracts/development'

// The environment variables the main process reads, as Config. A service yields the
// ones it needs where its layer is built, so a test can hand it others through a
// ConfigProvider layer (`bootApp(env, { layer })`) instead of changing process.env.

/**
 * Reads `config` from the running fiber's ConfigProvider. Every config here is
 * optional or has a default, so only a provider that cannot be read fails, and
 * that is a defect.
 */
const read = <A>(config: Config.Config<A>): Effect.Effect<A> => Effect.orDie(config)

/** The .AppImage file this copy runs from: the AppImage runtime sets APPIMAGE, and other installs have none. */
export const appImageFile: Effect.Effect<Option.Option<string>> = read(
  Config.option(Config.String('APPIMAGE')),
)

/** XDG_CURRENT_DESKTOP in lower case, such as `hyprland` or `kde`; empty when it is not set. */
export const currentDesktop: Effect.Effect<string> = read(
  Config.String('XDG_CURRENT_DESKTOP').pipe(
    Config.withDefault(''),
    Config.map((desktop) => desktop.toLowerCase()),
  ),
)

/** The folders PATH lists, as one string; empty when it is not set. */
export const searchPath: Effect.Effect<string> = read(
  Config.String('PATH').pipe(Config.withDefault('')),
)

/**
 * What `bun dev` (scripts/app.mjs) started this process with: the renderer's dev
 * server (VITE_DEV_SERVER_URL), and what to open (DEV_TARGET, `desktop` when it
 * is unset or not one of DEV_TARGETS).
 */
export const devServer: Effect.Effect<{ url: Option.Option<string>; target: DevTarget }> = read(
  Config.all({
    url: Config.option(Config.String('VITE_DEV_SERVER_URL')),
    target: Config.Literals(DEV_TARGETS, 'DEV_TARGET').pipe(
      Config.orElse(() => Config.succeed<DevTarget>('desktop')),
    ),
  }),
)

/**
 * The app runtime's ConfigProvider: this process's environment as it is when a
 * config is read. Effect's default provider keeps the first environment it read,
 * so a runtime built after `process.env` changed, as each test machine changes
 * it, would read the old one.
 */
export const EnvConfigLayer = ConfigProvider.layer(
  ConfigProvider.make((path) =>
    Effect.suspend(() => ConfigProvider.fromEnvRecord({ ...process.env }).load(path)),
  ),
)
