import type { RotationPhase } from '../../../shared/contracts/playlist'
import type { WallpaperKey } from '../../../shared/contracts/provider'
import type { Placement, ScreenState, SupervisorResults } from '../supervisor/supervisor'

export type RotationCommand =
  /**
   * Start a playlist on screens, one rotation per screen, replacing whatever
   * they show or rotate, in one `show`. Plays, even on a paused screen.
   */
  | { kind: 'start'; screens: string[]; playlistId: string }
  /**
   * All rotating screens when `screens` is left out. `next` and `previous` keep a
   * paused screen paused, with a full interval left. `pause` and `resume` pause
   * the backend and the clock together. `stop` ends rotation and leaves the
   * current wallpaper showing.
   */
  | { kind: 'next' | 'previous' | 'pause' | 'resume' | 'stop'; screens?: string[] }
  /**
   * Playlist `playlistId` was saved or deleted. Each of its rotations rebuilds
   * its play order and keeps the item it shows, or switches now when that item
   * was removed. Ends them when the playlist is gone or empty.
   */
  | { kind: 'reload'; playlistId: string }
  /**
   * Show every screen again in one `show` with `replace`: each rotating screen
   * with its item, and the rest as `others` places them from the screens no
   * rotation runs on. The first one, at launch, picks each rotation up from its
   * saved row first. Reapply uses it too.
   */
  | {
      kind: 'restore'
      others: (current: ReadonlyMap<string, ScreenState>) => Promise<Placement[]>
    }
  /** The system woke from suspend: each waiting rotation waits again from its saved deadline. */
  | { kind: 'wake' }

export type RotationFailure =
  /** The screen runs no rotation. */
  | 'not-rotating'
  /** The playlist is gone. */
  | 'no-playlist'
  /** The playlist has no items. */
  | 'empty-playlist'
  /** No item of the playlist is installed, so the rotation ended. */
  | 'nothing-playable'
  /** The backend is not installed. The rotation is kept for a later launch. */
  | 'missing-backend'
  | 'failed'

export interface RotationResult {
  changed: string[]
  failed: { screen: string; reason: RotationFailure; message?: string }[]
  /** `restore` only: how its `show` went, for every screen it placed. */
  shown?: SupervisorResults['show']
}

// ── Inside the rotation service ────────────────────────────────────────────

/** One rotation as its `playlist_rotations` row holds it. */
export interface RotationState {
  screen: string
  playlistId: string
  /** Raised by every write; scheduled work compares against it. */
  revision: number
  /** This cycle's play order. */
  sequence: WallpaperKey[]
  /** The item shown, or being applied, in `sequence`. */
  position: number
  phase: RotationPhase
  /** While waiting, the next switch; while applying after a failed show, the next try. */
  dueAt: number | null
  remainingMs: number | null
  /** Items in a row that could not be shown. */
  failures: number
}

/** What a rotation does after a restart, from its saved row alone. */
export type Recovery =
  /** The switch was saved but maybe not shown: show it again. */
  | { kind: 'reapply' }
  /** A show failed and the next try is not due yet: wait for it, then show the saved item. */
  | { kind: 'retry-later'; remainingMs: number }
  /** The item was showing and its time is not up: show it again and wait for the rest. */
  | { kind: 'restore-and-wait'; remainingMs: number }
  /** The deadline passed while the app was down: switch once. Missed switches are not replayed. */
  | { kind: 'switch-now' }
  | { kind: 'restore-paused' }
