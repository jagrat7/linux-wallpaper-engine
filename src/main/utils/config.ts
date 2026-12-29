import { Config, ConfigProvider, Effect, type Option } from 'effect'
import { DEV_TARGETS, type DevTarget } from '@wallpaperx/contracts/development'

/** The .AppImage file this copy runs from: the AppImage runtime sets APPIMAGE, and other installs have none. */
export const appImageFile: Effect.Effect<Option.Option<string>> = Effect.orDie(
  Config.option(Config.String('APPIMAGE')),
)

/** XDG_CURRENT_DESKTOP in lower case, such as `hyprland` or `kde`; empty when it is not set. */
export const currentDesktop: Effect.Effect<string> = Effect.orDie(
  Config.String('XDG_CURRENT_DESKTOP').pipe(
    Config.withDefault(''),
    Config.map((desktop) => desktop.toLowerCase()),
  ),
)

/** The folder programs keep their config in: XDG_CONFIG_HOME, or `~/.config`. */
export const configHome: Effect.Effect<string> = Effect.orDie(
  Config.String('XDG_CONFIG_HOME').pipe(
    Config.orElse(() => Config.String('HOME').pipe(Config.map((home) => `${home}/.config`))),
  ),
)

/** Where Omarchy is installed, as it tells the programs of its session (OMARCHY_PATH). */
export const omarchyPath: Effect.Effect<Option.Option<string>> = Effect.orDie(
  Config.option(Config.String('OMARCHY_PATH')),
)

/** The folders PATH lists, as one string; empty when it is not set. */
export const searchPath: Effect.Effect<string> = Effect.orDie(
  Config.String('PATH').pipe(Config.withDefault('')),
)

/**
 * The folder of another build of Lovely to run instead of the one that ships with
 * the app (WALLPAPERX_ENGINE), for work on the engine and for tests.
 */
export const engineOverride: Effect.Effect<Option.Option<string>> = Effect.orDie(
  Config.option(Config.String('WALLPAPERX_ENGINE')),
)

/**
 * What `bun dev` (scripts/app.mjs) started this process with: the renderer's dev
 * server (VITE_DEV_SERVER_URL), and what to open (DEV_TARGET, `desktop` when it
 * is unset or not one of DEV_TARGETS).
 */
export const devServer: Effect.Effect<{ url: Option.Option<string>; target: DevTarget }> =
  Effect.orDie(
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
