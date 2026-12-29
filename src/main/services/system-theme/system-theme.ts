import { homedir } from 'node:os'
import { Context, Effect, Layer, Option, Stream, SubscriptionRef, SynchronizedRef } from 'effect'
import type { SystemTheme } from '@wallpaperx/contracts/theme'
import { currentDesktop, omarchyPath } from '../../utils/config'
import { fromPromise } from '../../utils/effect'
import { readDesktopTheme, themeFolders } from '../../utils/theme-source'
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
import { hyprlandThemeProvider } from './providers/hyprland'
import { getOmarchyThemePaths, readOmarchyScheme } from './providers/omarchy'

/**
 * The desktop's light or dark scheme, palette, theme name and themes, read from the
 * platform (Electron or the desktop portal), the current desktop's theme files and
 * its theme source (utils/theme-source.ts). From the first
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
    ): Effect.Effect<void>

    /** Reads the scheme from `platform` from now on, moving the watch over to it when watching. */
    configurePlatform(platform: SystemThemePlatform): Effect.Effect<void>

    /**
     * The last theme read, which the watch keeps up to date, or a new read when
     * there is none or `fresh` is set. The first read starts the watch. A read
     * that fails logs a warning and gives the last theme read; with none, it dies.
     */
    getTheme(options?: { fresh?: boolean }): Effect.Effect<SystemTheme>
  }
>()('wallpaperx/SystemThemeService') {
  static readonly layer = Layer.effect(
    SystemThemeService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      const desktop = yield* currentDesktop
      const services = yield* Effect.context()
      const scope = yield* Effect.scope

      // The theme provider of the current desktop, picked once from XDG_CURRENT_DESKTOP
      const provider = desktopThemeProviders.find((candidate) => candidate.matches(desktop))
      // Files left by an Omarchy the user moved away from say nothing of this session
      const inOmarchy = provider === hyprlandThemeProvider && Option.isSome(yield* omarchyPath)
      const platform = yield* SubscriptionRef.make<SystemThemePlatform | null>(null)
      const lastTheme = yield* SynchronizedRef.make<SystemTheme | null>(null)
      // The theme source's files and the folders its themes are in, which the user's file can change
      const sourceFiles = yield* SubscriptionRef.make<readonly string[]>([])

      const refresh = SynchronizedRef.modifyEffect(lastTheme, (previous) =>
        Effect.gen(function* () {
          const scheme = (yield* SubscriptionRef.get(platform))?.readScheme() ?? null
          const desktopTheme = yield* readDesktopTheme
          const { name, watch: files } = desktopTheme
          const { folders, parents } = yield* themeFolders(desktopTheme)
          yield* SubscriptionRef.set(sourceFiles, [...files, ...parents])
          const detected = yield* fromPromise(() => detectSystemTheme(provider, scheme))
          const own = inOmarchy ? readOmarchyScheme(getOmarchyThemePaths(homedir())) : null
          return {
            ...detected,
            scheme: own ?? detected.scheme,
            name,
            themes: [...new Set([name ?? [], folders.map(({ theme }) => theme)].flat())].toSorted(),
          }
        }).pipe(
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

      const watch = Stream.mergeAll(
        [
          SubscriptionRef.changes(platform).pipe(
            Stream.switchMap((current) =>
              current === null ? Stream.empty : platformChanges(current),
            ),
          ),
          themeFileChanges(provider?.watchPaths ?? []).pipe(Stream.debounce(WATCH_DEBOUNCE_MS)),
          SubscriptionRef.changes(sourceFiles).pipe(
            Stream.changesWith((before, after) => before.join('\0') === after.join('\0')),
            Stream.switchMap(themeFileChanges),
            Stream.debounce(WATCH_DEBOUNCE_MS),
          ),
        ],
        { concurrency: 'unbounded' },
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

      const configurePlatform = (next: SystemThemePlatform) => SubscriptionRef.set(platform, next)

      return SystemThemeService.of({
        configureElectronPlatform: (nativeTheme, systemPreferences) =>
          Effect.suspend(() =>
            configurePlatform(electronTheme.createPlatform(nativeTheme, systemPreferences)),
          ),
        configurePlatform,
        getTheme: (options = {}) =>
          Effect.gen(function* () {
            yield* startWatching
            const last = yield* SynchronizedRef.get(lastTheme)
            return last === null || options.fresh ? yield* refresh : last
          }).pipe(Effect.orDie),
      })
    }),
  )
}
