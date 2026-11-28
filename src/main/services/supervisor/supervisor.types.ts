import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import type { StartFailureReason } from '../renderers/renderer'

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
   * A screen whose start fails is forgotten, except on `missing-backend`, where it stays saved and not live.
   * With `replace`, every screen that was not placed is cleared and forgotten. Restore and reapply use it.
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
    failed: { screens: string[]; reason: StartFailureReason; message?: string }[]
    /** Screens that started but could not be paused again. */
    pauseFailed: string[]
  }
  stop: { stopped: string[] }
  pause: { changed: string[]; failed: string[] }
  resume: { changed: string[]; failed: string[] }
}
