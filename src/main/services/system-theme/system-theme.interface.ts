import type { ThemeScheme } from '@wallpaperx/contracts/theme'

export interface SystemThemePlatform {
  readScheme(): ThemeScheme
  subscribe(onChange: () => void): () => void
}
