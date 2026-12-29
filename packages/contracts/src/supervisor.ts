import type { Effect } from 'effect'
import type { StartFailureReason } from './renderer'
import type { WallpaperKey } from './provider'
import type { ScreenItem, WallpaperKind } from './wallpaper'

// The commands the supervisor takes and what it answers with
// (docs/adr/0003-supervisor-takes-commands.md)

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

/** Builds placements inside the queue, from the screens as they are then. */
export type PlacementsFrom = (
  current: ReadonlyMap<string, ScreenState>,
) => Effect.Effect<Placement[], Error>

export type SupervisorCommand =
  /**
   * Put items on screens, replacing what is there. What a screen showed stops
   * only once its new item can be seen, so the desktop never shows in between.
   * The rest of a stopped session restarts together, as one start, with its own item.
   * A new session on a screen marked paused is paused again.
   * A screen whose start fails keeps playing what it showed. One that showed nothing is forgotten, except on `missing-backend` or `unusable-backend`, where it stays saved and not live.
   * Announces `wallpaper.applied`.
   */
  | { kind: 'show'; placements: Placement[] }
  /**
   * Start every screen again with what it shows, in one `show`. A screen that is
   * not placed again is cleared and forgotten, or keeps what it has when a
   * start finds the backend missing or unusable.
   * The launch uses it to bring back the last run's screens, and a change of
   * settings or of a wallpaper's overrides to apply it: the renderer reads both
   * when it starts. Screens showing the same wallpaper with the same paused mark
   * share one start; a screen playing a playlist gets its own, since it switches
   * on its own. A paused screen stays paused. In window mode everything goes into the one window:
   * what the window showed, or else the first screen's item; out of it, the
   * window is cleared.
   *
   * `instead` places some screens itself, as the rotation service does for the
   * screens whose playlist moved on while the app was closed.
   *
   * With `kinds`, only the screens showing those kinds start again, and the
   * rest are left alone, as a change of the image renderer needs. With
   * `wallpaperId`, only the screens showing that wallpaper, as a change of its
   * overrides needs.
   */
  | {
      kind: 'restart'
      kinds?: WallpaperKind[]
      wallpaperId?: WallpaperKey
      instead?: PlacementsFrom
    }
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
