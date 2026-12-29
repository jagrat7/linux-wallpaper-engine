import type { PlaylistHalf } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Placement, ScreenState } from '@wallpaperx/contracts/supervisor'
import type { WallpaperKind } from '@wallpaperx/contracts/wallpaper'

export type RotationCommand =
  /**
   * Start a playlist on screens, one rotation per screen, replacing whatever
   * they show or rotate, in one `show`. Every connected screen when `screens` is
   * left out; the one window in window mode. Plays, even on a paused screen. A
   * screen it cannot start on goes back to what it showed and played.
   */
  | { kind: 'start'; screens?: string[]; playlistId: string }
  /**
   * All rotating screens when `screens` is left out. `next` and `previous` keep a
   * paused screen paused, with a full interval left. `pause` and `resume` pause
   * the backend and the clock together. `stop` ends rotation, also one that only
   * waits for a later launch, and leaves the current wallpaper showing; in window mode the window's goes with any screen named.
   */
  | { kind: 'next' | 'previous' | 'pause' | 'resume' | 'stop'; screens?: string[] }
  /**
   * Playlist `playlistId` was saved or deleted, or its rules stand for other
   * wallpapers now; without one, every playlist playing, as when the user's city changed. Each of its rotations takes the new play order and keeps the
   * item it shows, or switches now when that item is gone from it. Ends them when
   * the playlist is gone or empty. While its rules find nothing, each keeps its item.
   */
  | { kind: 'reload'; playlistId?: string }
  /**
   * Start every screen again, as the supervisor's `restart`, with each rotating
   * screen on its item. The first one, at launch, picks each rotation up from its
   * saved row first. A change of the settings uses it too, since window mode moves
   * a rotation into the window.
   */
  | { kind: 'restore' }
  /** The system woke from suspend: each waiting rotation waits again from its saved deadline. */
  | { kind: 'wake' }

export type RotationFailure =
  /** The screen runs no rotation. */
  | 'not-rotating'
  /** The playlist is gone. */
  | 'no-playlist'
  /** The playlist has no items. */
  | 'empty-playlist'
  /** The playlist's items stand for no wallpaper with the desktop's theme as it is. */
  | 'nothing-now'
  /** No item of the playlist is installed, so the rotation ended. */
  | 'nothing-playable'
  /** The backend is missing, or a version the app cannot drive. The rotation is kept for a later launch. */
  | 'missing-backend'
  | 'unusable-backend'
  | 'failed'

export interface RotationResult {
  changed: string[]
  /** With the `kind` of the wallpaper that did not start, when it got that far. */
  failed: { screen: string; reason: RotationFailure; message?: string; kind?: WallpaperKind }[]
}

// ── Inside the rotation service ────────────────────────────────────────────

/** Where a rotation is: showing its next item, waiting for its next switch, or paused. */
export type RotationPhase = 'applying' | 'waiting' | 'paused'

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
  /** The list `sequence` comes from; always `day` for a playlist that is not split. */
  half: PlaylistHalf
  /** Where the other list of a day and night playlist stopped; null until it has played. */
  parked: Pick<RotationState, 'sequence' | 'position'> | null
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

/** Which way a rotation moves: forward on its own, or as the user asked. */
export type Direction = 1 | -1

/** What a rotation's fiber does next. */
export type Step =
  /** Wait for the saved deadline, then switch. */
  | { kind: 'wait'; state: RotationState }
  /** The deadline passed: save the next item as applying. */
  | { kind: 'switch'; state: RotationState }
  /** Show the saved item, then wait or retry; `by` is the way a failure streak walks. */
  | { kind: 'apply'; state: RotationState; by: Direction }
  /** A show failed: wait a little, then show the saved item. */
  | { kind: 'retry'; state: RotationState; by: Direction }
  /**
   * Nothing could be shown: show the wallpaper that was there before, when it is gone, then go on
   * with `after`, or end.
   */
  | { kind: 'put-back'; wallpaper: ScreenState; after?: Step }

/** The item a rotation shows next. */
export interface Resolved {
  state: RotationState
  item: Placement['item']
  /** How long it shows. */
  delay: number
  /** The playlist's overrides it starts with, as text, to tell when they changed. */
  overrides: string
}

/** Why a rotation has no item to show, and what its screen does next, when that is something. */
export interface Unresolved {
  reason: 'no-playlist' | 'nothing-playable'
  message?: string
  next?: Step
}

/** How a show went for one screen. */
export type Outcome = 'shown' | { reason: RotationFailure; message?: string }
