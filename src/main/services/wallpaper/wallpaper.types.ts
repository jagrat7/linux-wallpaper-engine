import type { WallpaperKey } from '../../../shared/contracts/provider'
import type { ApplyWallpaperOptions, WallpaperOverrides } from '../../../shared/contracts/wallpaper'

// ── Result types ───────────────────────────────────────────────────────────

export interface MutationResult {
  success: boolean
  error?: string
  screens?: string[]
}

export interface ActiveWallpaperEntry {
  screen: string
  wallpaper: ApplyWallpaperOptions
  title: string
  thumbnail: string
  // The name of the playlist the screen runs, if any
  playlist?: string
  // Whether the screen's process is currently frozen (paused)
  paused: boolean
}

export type { DebugInfo } from '../../../shared/contracts/wallpaper'

// ── Overrides mutation ─────────────────────────────────────────────────────

// By the wallpaper's id, so they survive a move of its folder
export type OverrideMutation =
  | { op: 'get'; wallpaperId: WallpaperKey }
  | { op: 'save'; wallpaperId: WallpaperKey; overrides: WallpaperOverrides }
  | { op: 'reset'; wallpaperId: WallpaperKey }

// ── Service  action ─────────────────────────────────────────────────────────

export type ServiceAction =
  | { kind: 'getLogs'; screen: string }
  | { kind: 'clearLogs'; screen: string }
  /** Every provider starts a fresh scan; the next catalog read waits on it */
  | { kind: 'invalidateCache' }

// ── Apply target ───────────────────────────────────────────────────────────

export type ApplyTarget =
  /** A wallpaper; options left out are filled from settings */
  | { kind: 'wallpaper'; options: Partial<ApplyWallpaperOptions> & { backgroundId: string } }
  /** An installed wallpaper not already showing, when there is one */
  | { kind: 'random'; screen?: string }
  /** A playlist by its id, replacing whatever the screens were running; playing unless `paused` */
  | {
      kind: 'playlist'
      id: string
      screens: string[]
      stampLastApplied: boolean
      paused?: boolean
    }
  /** Respawn every screen with the current settings */
  | { kind: 'reapply' }
  /** Bring back the last run's wallpapers; once, at launch */
  | { kind: 'restore' }

export type ApplyResult = MutationResult & {
  /** The wallpaper a random apply picked */
  wallpaperTitle?: string
}
