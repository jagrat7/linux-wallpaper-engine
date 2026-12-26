import type { SystemThemePalette } from '@wallpaperx/contracts/theme'

export type DesktopThemeProvider = {
  matches: (desktop: string) => boolean
  watchPaths: readonly string[]
  readPalette: () => SystemThemePalette | null
}
