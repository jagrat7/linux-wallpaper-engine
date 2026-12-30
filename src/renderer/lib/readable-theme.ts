import type { Color } from '@/lib/contrast'

/** How strongly the blurred wallpaper is drawn behind a page. */
export const WALLPAPER_OPACITY = 0.4
/** How much of the page's colour is laid over it again. */
export const PAGE_VEIL = 0.3

/** The theme's tokens, by CSS name without the dashes, such as `muted-foreground`. */
export type ThemeTokens = Record<string, string>

export const readableTheme = (tokens: ThemeTokens): ThemeTokens => tokens

export const wallpaperOpacity = (_background: Color, _picture: readonly Color[]): number =>
  WALLPAPER_OPACITY
