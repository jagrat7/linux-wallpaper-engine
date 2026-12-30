import { Atom } from 'effect/reactivity'
import type { Color } from '@/lib/contrast'

export const selectedWallpaperBackgroundUrlAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
)

/**
 * Whether a wallpaper background image is actually painted on screen. Owned by
 * `WallpaperBackground`, which is the only component that renders it — reading
 * this instead of re-deriving the condition keeps dependent styling (see
 * `useGlass`) in step with what is really visible.
 */
export const wallpaperBackgroundPaintedAtom = Atom.make(false).pipe(Atom.keepAlive)

/** The page's own colour in the theme shown. `ThemeProvider` sets it, for what is drawn behind a page. */
export const pageBackgroundAtom = Atom.make<Color | null>(null).pipe(Atom.keepAlive)
