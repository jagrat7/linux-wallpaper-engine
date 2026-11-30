import type { ScreenItem, WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import type { RenderSession, StartFailureReason } from '../renderers/renderer'

export interface Placement {
  /**
   * Left out, every connected screen. In window mode the one window stands in
   * for whatever is named, as nothing draws on a real screen then.
   */
  screens?: string[]
  item: ScreenItem
  /** Left out keeps the screen's paused mark, as reapply and restore need. */
  paused?: boolean
}

export interface ScreenState {
  item: ScreenItem
  paused: boolean
  /** False when the screen has no session: read back from the database, or kept after a missing backend. */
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
   * A screen whose start fails is forgotten, except on `missing-backend` or `unusable-backend`, where it keeps what it showed before, saved and not live.
   * With `replace`, every screen that was not placed is cleared and forgotten.
   * If a start in the same command finds the backend missing or unusable, those screens stay saved and not live.
   * Announces `wallpaper.applied`.
   */
  | { kind: 'show'; placements: Placements; replace?: boolean }
  /**
   * Start every screen again with what it shows, as a `show` with `replace`.
   * The launch uses it to bring back the last run's screens, and a change of
   * settings or of a wallpaper's overrides to apply it: the renderer reads both
   * when it starts. Screens showing the same thing with the same paused mark
   * share one start. A paused screen stays paused. In window mode everything goes into the one window:
   * what the window showed, or else the first screen's item; out of it, the
   * window is cleared.
   *
   * With `kinds`, only the screens showing those kinds start again, and the
   * rest are left alone, as a change of the image renderer needs: it is a
   * `show` without `replace`.
   */
  | { kind: 'restart'; kinds?: WallpaperKind[] }
  /**
   * Clear screens. All screens when `screens` is left out; in window mode the
   * window goes with any screen named.
   * A screen that is not live is cleared through its renderer's `clear`.
   * The rest of a stopped session restarts as in `show`.
   * Announces `wallpaper.stopped`.
   */
  | { kind: 'stop'; screens?: string[] }
  /** A screen that is not live goes in `failed`. Announces `wallpaper.paused` or `wallpaper.resumed` when any changed. */
  | { kind: 'pause'; screens?: string[] }
  | { kind: 'resume'; screens?: string[] }

export interface ShowResult {
  shown: string[]
  /** Starts that failed, including a restart of the rest of a stopped session. */
  failed: { screens: string[]; reason: StartFailureReason; message?: string }[]
  /** Screens that started but could not be paused again. They are marked not paused. */
  pauseFailed: string[]
}

export interface SupervisorResults {
  show: ShowResult
  restart: ShowResult
  stop: { stopped: string[] }
  pause: { changed: string[]; failed: string[] }
  resume: { changed: string[]; failed: string[] }
}

// ── Inside the supervisor ──────────────────────────────────────────────────

/** A placement once its screens are known. */
export type PlacedItem = Placement & { screens: string[] }

/** What the supervisor keeps per screen. A screen with no `session` is not live. */
export interface ScreenEntry {
  item: ScreenItem
  paused: boolean
  session?: RenderSession
}

/** What is saved of one screen in `screen_state`, so the next launch can restore it. */
export type SavedScreen = Pick<ScreenEntry, 'item' | 'paused'>

/** A start the supervisor makes: screens that should end up in one or more sessions. */
export interface Start {
  screens: string[]
  item: ScreenItem
  /** Left out keeps each screen's paused mark */
  paused?: boolean
}
