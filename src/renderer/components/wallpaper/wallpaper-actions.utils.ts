import type { TargetScreens } from '@/contexts/atoms/display-atoms'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

/** What a tile's button does now. `applying` and `downloading` are under way, so it waits. */
export type WallpaperAction = 'apply' | 'applying' | 'stop' | 'download' | 'downloading'

/** Where one wallpaper stands: on disk, on a screen, and what is under way. */
export interface WallpaperState {
  /** Its folder or file, or null when it is not on disk. */
  path: string | null
  /** The screens that show it. */
  activeScreens: string[]
  isApplying: boolean
  /** How much of its download is done, 0 to 100, or null when none is running. */
  downloadPercent: number | null
}

/**
 * What the button on `wallpaper`'s tile does, or undefined when nothing here can
 * draw it, such as Wallpaper Engine's `application` type, a Windows program.
 */
export function wallpaperAction(
  { type }: Pick<Wallpaper, 'type'>,
  { path, activeScreens, isApplying, downloadPercent }: WallpaperState,
): WallpaperAction | undefined {
  if (isApplying) return 'applying'
  if (activeScreens.length > 0) return 'stop'
  if (type === 'application') return undefined
  if (path) return 'apply'
  return downloadPercent === null ? 'download' : 'downloading'
}

/**
 * The screen Apply targets, or null for all of them. `screens` holds the
 * user's pick for each wallpaper and playlist.
 */
export function resolveTargetScreen(
  displays: { name: string }[] | undefined,
  screens: TargetScreens,
  itemId: string,
): string | null {
  const picked = Object.hasOwn(screens, itemId) ? screens[itemId] : null
  if (!picked) return null
  // Trust the stored pick while displays are still loading so the
  // button label stays stable across app restarts
  if (!displays) return picked
  // Single display: targeting is meaningless, use the all-displays default
  if (displays.length <= 1) return null
  // Stored screen may have been unplugged — fall back to all displays
  return displays.some((d) => d.name === picked) ? picked : null
}
