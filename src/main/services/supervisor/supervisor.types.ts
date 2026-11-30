import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import type { RenderSession } from '@wallpaperx/contracts/renderer'
import type { Placement } from '@wallpaperx/contracts/supervisor'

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
