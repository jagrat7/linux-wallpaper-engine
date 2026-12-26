import type { SystemThemePalette, ThemeScheme } from '@wallpaperx/contracts/theme'

export type DesktopThemeProvider = {
  matches: (desktop: string) => boolean
  watchPaths: readonly string[]
  readPalette: () => SystemThemePalette | null
  /** Light or dark as the theme's own files say, for a desktop that tells the portal later. Null when they do not. */
  readScheme?: () => ThemeScheme | null
}
