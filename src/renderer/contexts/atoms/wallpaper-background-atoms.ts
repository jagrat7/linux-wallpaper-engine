import { Atom } from 'effect/reactivity'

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
