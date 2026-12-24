import { Context, Effect, Layer, Stream, SubscriptionRef, SynchronizedRef } from 'effect'
import type { SystemTheme } from '@wallpaperx/contracts/theme'
import { currentDesktop } from '../../utils/config'
import { InvalidationService } from '../invalidation'
import type { SystemThemePlatform } from './system-theme.interface'
import {
  detectSystemTheme,
  electronTheme,
  platformChanges,
  sameTheme,
  themeFileChanges,
  WATCH_DEBOUNCE_MS,
} from './system-theme.utils'
import { desktopThemeProviders } from './providers'

/**
 * The desktop's light or dark scheme and palette, read from the platform (Electron
 * or the desktop portal) and the current desktop's theme files. From the first
 * read on, it watches them and announces `settings.systemTheme` on the
 * invalidation service when the theme changes. The watch is a fiber in the
 * layer's scope, so it stops when the layer is released.
 */
export class SystemThemeService extends Context.Service<
  SystemThemeService,
  {
    /** Reads the scheme from Electron's native theme and system preferences. */
    configureElectronPlatform(
      nativeTheme: typeof import('electron').nativeTheme,
      systemPreferences: typeof import('electron').systemPreferences,
    ): void

    /** Reads the scheme from `platform` from now on, moving the watch over to it when watching. */
    configurePlatform(platform: SystemThemePlatform): void

    /**
     * The current system theme, read again. The first read starts the watch. A read
     * that fails logs a warning and gives the last theme read; with none, it dies.
     */
    readonly getTheme: Effect.Effect<SystemTheme>
  }
>()('wallpaperx/SystemThemeService') {
  static readonly layer = Layer.effect(
    SystemThemeService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      const desktop = yield* currentDesktop
      // The watch runs with the services this layer is built with, until its scope closes
      const services = yield* Effect.context()
      const scope = yield* Effect.scope

      // The theme provider of the current desktop, picked once from XDG_CURRENT_DESKTOP
      const provider = desktopThemeProviders.find((candidate) => candidate.matches(desktop))
      const platform = yield* SubscriptionRef.make<SystemThemePlatform | null>(null)
      // The last theme read without error. A refresh holds it while it reads, so reads
      // happen one at a time and each one compares against the one before
      const lastTheme = yield* SynchronizedRef.make<SystemTheme | null>(null)

      const refresh = SynchronizedRef.modifyEffect(lastTheme, (previous) =>
        SubscriptionRef.get(platform).pipe(
          Effect.flatMap((current) =>
            Effect.tryPromise(() => detectSystemTheme(provider, current?.readScheme() ?? null)),
          ),
          Effect.tap((theme) =>
            previous !== null && !sameTheme(previous, theme)
              ? Effect.sync(() => invalidation.emit('settings.systemTheme'))
              : Effect.void,
          ),
          Effect.map((theme) => [theme, theme] as const),
          Effect.catch((error) =>
            Effect.logWarning('Failed to refresh system theme:', error).pipe(
              Effect.andThen(
                previous === null
                  ? Effect.fail(error)
                  : Effect.succeed([previous, previous] as const),
              ),
            ),
          ),
        ),
      )

      // The platform's own change events read the theme again at once, and theme
      // file writes once they stop for WATCH_DEBOUNCE_MS. Changes that come while a
      // read runs need only one more read after it
      const watch = Stream.merge(
        SubscriptionRef.changes(platform).pipe(
          Stream.switchMap((current) =>
            current === null ? Stream.empty : platformChanges(current),
          ),
        ),
        themeFileChanges(provider?.watchPaths ?? []).pipe(Stream.debounce(WATCH_DEBOUNCE_MS)),
      ).pipe(
        Stream.buffer({ capacity: 1, strategy: 'sliding' }),
        Stream.runForEach(() => Effect.ignore(refresh)),
        Effect.provideContext(services),
      )

      let watching = false
      const startWatching = Effect.suspend(() => {
        if (watching) return Effect.void
        watching = true
        return Effect.asVoid(Effect.forkIn(watch, scope))
      })

      const configurePlatform = (next: SystemThemePlatform): void =>
        Effect.runSync(SubscriptionRef.set(platform, next))

      return SystemThemeService.of({
        configureElectronPlatform: (nativeTheme, systemPreferences) =>
          configurePlatform(electronTheme.createPlatform(nativeTheme, systemPreferences)),
        configurePlatform,
        getTheme: startWatching.pipe(Effect.andThen(refresh), Effect.orDie),
      })
    }),
  )
}
