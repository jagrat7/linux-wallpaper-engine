import type { LastAppliedTarget } from '@/contexts/atoms/display-atoms'
import { KIND_RENDERERS } from '@wallpaperx/contracts/provider'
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
  { kind, type }: Pick<Wallpaper, 'kind' | 'type'>,
  { path, activeScreens, isApplying, downloadPercent }: WallpaperState,
): WallpaperAction | undefined {
  if (isApplying) return 'applying'
  if (activeScreens.length > 0) return 'stop'
  if (type === 'application' || KIND_RENDERERS[kind].length === 0) return undefined
  if (path) return 'apply'
  return downloadPercent === null ? 'download' : 'downloading'
}

/**
 * The screen Apply targets, or null for all of them. `lastApplied` is the user's
 * remembered pick, which counts only for the wallpaper or playlist it was applied to.
 */
export function resolveTargetScreen(
  displays: { name: string }[] | undefined,
  lastApplied: LastAppliedTarget | null,
  itemId: string,
): string | null {
  // The remembered screen belongs to a different wallpaper/playlist
  if (!lastApplied || lastApplied.itemId !== itemId) return null
  // Trust the stored pick while displays are still loading so the
  // button label stays stable across app restarts
  if (!displays) return lastApplied.screen
  // Single display: targeting is meaningless, use the all-displays default
  if (displays.length <= 1) return null
  // Stored screen may have been unplugged — fall back to all displays
  return displays.some((d) => d.name === lastApplied.screen) ? lastApplied.screen : null
}
