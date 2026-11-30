import type { FSWatcher } from 'node:fs'
import { invalidationService } from '../invalidation'
import type { ISystemThemeService, SystemThemePlatform } from './system-theme.interface'
import {
  detectSystemTheme,
  electronTheme,
  themeRefresh,
  WATCH_DEBOUNCE_MS,
  watchThemeFiles,
} from './system-theme.utils'
import { desktopThemeProviders } from './providers'

export type { SystemThemePlatform } from './system-theme.interface'
export type { SystemTheme } from './system-theme.types'

/**
 * The desktop's light or dark scheme and palette, read from the platform (Electron
 * or the desktop portal) and the current desktop's theme files. While watching, a
 * change announces `settings.systemTheme` on the invalidation service.
 */
class SystemThemeService implements ISystemThemeService {
  private static instance: SystemThemeService | null = null

  // The theme provider of the current desktop, picked once from XDG_CURRENT_DESKTOP
  private provider = desktopThemeProviders.find((candidate) =>
    candidate.matches(process.env.XDG_CURRENT_DESKTOP?.toLowerCase() ?? ''),
  )
  private platform: SystemThemePlatform | null = null
  private watching = false
  private fileWatchers: FSWatcher[] = []
  private stopPlatformWatching: (() => void) | null = null
  private refreshCoordinator = themeRefresh.createCoordinator({
    detect: () => detectSystemTheme(this.provider, this.platform?.readScheme() ?? null),
    debounceMs: WATCH_DEBOUNCE_MS,
    onChange: () => invalidationService.emit('settings.systemTheme'),
    onError: (error) => console.warn('Failed to refresh system theme:', error),
  })

  private constructor() {}

  static getInstance(): SystemThemeService {
    if (!SystemThemeService.instance) {
      SystemThemeService.instance = new SystemThemeService()
    }
    return SystemThemeService.instance
  }

  /** Reads the scheme from Electron's native theme and system preferences. */
  configureElectronPlatform(
    nativeTheme: typeof import('electron').nativeTheme,
    systemPreferences: typeof import('electron').systemPreferences,
  ): void {
    this.configurePlatform(electronTheme.createPlatform(nativeTheme, systemPreferences))
  }

  /** Reads the scheme from `nextPlatform` from now on, moving the watch over to it when watching. */
  configurePlatform(nextPlatform: SystemThemePlatform): void {
    this.stopPlatformWatching?.()
    this.platform = nextPlatform
    this.stopPlatformWatching = this.watching
      ? this.platform.subscribe(this.refreshCoordinator.requestRefresh)
      : null
  }

  /** The current system theme. Starts watching for changes on the first call. */
  getTheme() {
    if (!this.watching) this.startWatching()
    return this.refreshCoordinator.refresh()
  }

  /** Watches the platform and the desktop's theme files; does nothing when already watching. */
  startWatching(): void {
    if (this.watching) return
    this.watching = true
    this.stopPlatformWatching =
      this.platform?.subscribe(this.refreshCoordinator.requestRefresh) ?? null
    this.fileWatchers = watchThemeFiles(
      this.provider?.watchPaths ?? [],
      this.refreshCoordinator.requestDebouncedRefresh,
      (error) => console.warn('Failed to watch system theme:', error),
    )
  }

  /** Stops every watch and drops a pending debounced refresh. */
  stopWatching(): void {
    if (!this.watching) return
    this.watching = false
    this.stopPlatformWatching?.()
    this.stopPlatformWatching = null
    this.fileWatchers.forEach((watcher) => watcher.close())
    this.fileWatchers = []
    this.refreshCoordinator.cancelDebouncedRefresh()
  }
}

export const systemThemeService = SystemThemeService.getInstance()
