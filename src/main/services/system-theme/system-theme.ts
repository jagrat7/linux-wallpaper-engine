import type { FSWatcher } from 'node:fs'
import { Context, Effect, Layer } from 'effect'
import type { SystemTheme } from '@wallpaperx/contracts/theme'
import { InvalidationService } from '../invalidation'
import type { SystemThemePlatform } from './system-theme.interface'
import {
  detectSystemTheme,
  electronTheme,
  themeRefresh,
  WATCH_DEBOUNCE_MS,
  watchThemeFiles,
} from './system-theme.utils'
import { desktopThemeProviders } from './providers'

/**
 * The desktop's light or dark scheme and palette, read from the platform (Electron
 * or the desktop portal) and the current desktop's theme files. While watching, a
 * change announces `settings.systemTheme` on the invalidation service. Stops
 * watching when its layer is released.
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

    /** The current system theme. Starts watching for changes on the first read. */
    readonly getTheme: Effect.Effect<SystemTheme>

    /** Watches the platform and the desktop's theme files; does nothing when already watching. */
    startWatching(): void

    /** Stops every watch and drops a pending debounced refresh. */
    stopWatching(): void
  }
>()('wallpaperx/SystemThemeService') {
  static readonly layer = Layer.effect(
    SystemThemeService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService

      // The theme provider of the current desktop, picked once from XDG_CURRENT_DESKTOP
      const provider = desktopThemeProviders.find((candidate) =>
        candidate.matches(process.env.XDG_CURRENT_DESKTOP?.toLowerCase() ?? ''),
      )
      let platform: SystemThemePlatform | null = null
      let watching = false
      let fileWatchers: FSWatcher[] = []
      let stopPlatformWatching: (() => void) | null = null
      const refreshCoordinator = themeRefresh.createCoordinator({
        detect: () => detectSystemTheme(provider, platform?.readScheme() ?? null),
        debounceMs: WATCH_DEBOUNCE_MS,
        onChange: () => invalidation.emit('settings.systemTheme'),
        onError: (error) => console.warn('Failed to refresh system theme:', error),
      })

      const configurePlatform = (nextPlatform: SystemThemePlatform): void => {
        stopPlatformWatching?.()
        platform = nextPlatform
        stopPlatformWatching = watching
          ? platform.subscribe(refreshCoordinator.requestRefresh)
          : null
      }

      const startWatching = (): void => {
        if (watching) return
        watching = true
        stopPlatformWatching = platform?.subscribe(refreshCoordinator.requestRefresh) ?? null
        fileWatchers = watchThemeFiles(
          provider?.watchPaths ?? [],
          refreshCoordinator.requestDebouncedRefresh,
          (error) => console.warn('Failed to watch system theme:', error),
        )
      }

      const stopWatching = (): void => {
        if (!watching) return
        watching = false
        stopPlatformWatching?.()
        stopPlatformWatching = null
        fileWatchers.forEach((watcher) => watcher.close())
        fileWatchers = []
        refreshCoordinator.cancelDebouncedRefresh()
      }

      yield* Effect.addFinalizer(() => Effect.sync(stopWatching))

      return SystemThemeService.of({
        configureElectronPlatform: (nativeTheme, systemPreferences) =>
          configurePlatform(electronTheme.createPlatform(nativeTheme, systemPreferences)),
        configurePlatform,
        getTheme: Effect.promise(() => {
          if (!watching) startWatching()
          return refreshCoordinator.refresh()
        }),
        startWatching,
        stopWatching,
      })
    }),
  )
}
