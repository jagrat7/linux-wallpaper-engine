import type { SystemTheme, ThemeScheme } from '@wallpaperx/contracts/theme'

export interface SystemThemePlatform {
  readScheme(): ThemeScheme
  subscribe(onChange: () => void): () => void
}

// ── System theme service ──────────────────────────────────────────────────

export interface ISystemThemeService {
  configureElectronPlatform(
    nativeTheme: typeof import('electron').nativeTheme,
    systemPreferences: typeof import('electron').systemPreferences,
  ): void
  configurePlatform(platform: SystemThemePlatform): void

  // Theme query
  getTheme(): Promise<SystemTheme>

  // Theme watching
  startWatching(): void
  stopWatching(): void
}
