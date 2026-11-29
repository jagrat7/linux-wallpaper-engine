import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import type { RenderSession, StartFailureReason } from '../renderers/renderer'
import type { ActiveWallpapersSchema } from '../store'

export interface Placement {
  screens: string[]
  item: ScreenItem
  /** Left out keeps the screen's paused mark, as reapply and restore need. */
  paused?: boolean
}

export interface ScreenState {
  item: ScreenItem
  paused: boolean
  /** False when the screen has no session: read back from disk, or kept after a missing backend. */
  live: boolean
}

/** A list, or a function that builds the list inside the queue from the screens as they are then. */
export type Placements =
  | Placement[]
  | ((current: ReadonlyMap<string, ScreenState>) => Promise<Placement[]>)

export type SupervisorCommand =
  /**
   * Put items on screens, replacing what is there.
   * The rest of a stopped session restarts together, as one start, with its own item.
   * A new session on a screen marked paused is paused again.
   * A screen whose start fails is forgotten, except on `missing-backend`, where it keeps what it showed before, saved and not live.
   * With `replace`, every screen that was not placed is cleared and forgotten. Restore and reapply use it.
   * If a start in the same command finds the backend missing, those screens stay saved and not live.
   */
  | { kind: 'show'; placements: Placements; replace?: boolean }
  /**
   * Clear screens. All screens when `screens` is left out.
   * A screen that is not live is cleared through its renderer's `clear`.
   * The rest of a stopped session restarts as in `show`.
   */
  | { kind: 'stop'; screens?: string[] }
  /** A screen that is not live goes in `failed`. */
  | { kind: 'pause'; screens?: string[] }
  | { kind: 'resume'; screens?: string[] }

export interface SupervisorResults {
  show: {
    shown: string[]
    /** Starts that failed, including a restart of the rest of a stopped session. */
    failed: { screens: string[]; reason: StartFailureReason; message?: string }[]
    /** Screens that started but could not be paused again. They are marked not paused. */
    pauseFailed: string[]
  }
  stop: { stopped: string[] }
  pause: { changed: string[]; failed: string[] }
  resume: { changed: string[]; failed: string[] }
}

// ── Inside the supervisor ──────────────────────────────────────────────────

/** What the supervisor keeps per screen. A screen with no `session` is not live. */
export interface ScreenEntry {
  item: ScreenItem
  paused: boolean
  session?: RenderSession
}

/** The part of the active-wallpapers store that screens are saved to. Today's shape and keys. */
export type SavedScreens = Pick<
  ActiveWallpapersSchema,
  'activeWallpapers' | 'activePlaylists' | 'pausedScreens' | 'screenGroups'
>
