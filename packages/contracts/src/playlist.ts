import { Schema } from 'effect'
import { WallpaperKey } from './provider'
import { EngineOverrides } from './wallpaper'

// Playlist settings
export const PLAYLIST_ORDER_OPTIONS = [
  { label: 'Sequential', value: 'sequential' },
  { label: 'Random', value: 'random' },
] as const
export type PlaylistOrder = (typeof PLAYLIST_ORDER_OPTIONS)[number]['value']
export const PLAYLIST_ORDER_VALUES = PLAYLIST_ORDER_OPTIONS.map((o) => o.value)

export const PLAYLIST_TIME_UNIT_OPTIONS = [
  { label: 'sec', value: 'seconds' },
  { label: 'min', value: 'minutes' },
  { label: 'hr', value: 'hours' },
] as const
export type PlaylistTimeUnit = (typeof PLAYLIST_TIME_UNIT_OPTIONS)[number]['value']
export const PLAYLIST_TIME_UNIT_VALUES = PLAYLIST_TIME_UNIT_OPTIONS.map((o) => o.value)

export const PLAYLIST_MODE_OPTIONS = [{ label: 'Timer', value: 'timer' }] as const
export type PlaylistMode = (typeof PLAYLIST_MODE_OPTIONS)[number]['value']
export const PLAYLIST_MODE_VALUES = PLAYLIST_MODE_OPTIONS.map((o) => o.value)

/** How a playlist plays. Checks the playlist RPC inputs; the type comes from it. */
export const PlaylistSettings = Schema.Struct({
  /** Minutes between switches (engine format) */
  delay: Schema.Number.check(Schema.isGreaterThan(0)),
  timeunit: Schema.Literals(PLAYLIST_TIME_UNIT_VALUES),
  mode: Schema.Literals(PLAYLIST_MODE_VALUES),
  order: Schema.Literals(PLAYLIST_ORDER_VALUES),
  updateonpause: Schema.Boolean,
  videosequence: Schema.Boolean,
  /** Per-playlist engine flag overrides; unset keys fall back to global settings */
  overrides: Schema.optional(EngineOverrides),
})
export type PlaylistSettings = typeof PlaylistSettings.Type

export const DEFAULT_PLAYLIST_SETTINGS: PlaylistSettings = {
  delay: 1,
  timeunit: PLAYLIST_TIME_UNIT_OPTIONS[0].value,
  mode: PLAYLIST_MODE_OPTIONS[0].value,
  order: PLAYLIST_ORDER_OPTIONS[0].value,
  updateonpause: false,
  videosequence: false,
}

/** A playlist as the editor saves it; the database gives it its id. */
export const PlaylistDraft = Schema.Struct({
  name: Schema.NonEmptyString,
  /**
   * The wallpapers in play order, by id. One whose files are gone keeps its
   * place, so the user can reinstall it or remove it.
   */
  items: Schema.mutable(Schema.Array(WallpaperKey)),
  settings: PlaylistSettings,
})
export type PlaylistDraft = typeof PlaylistDraft.Type

/** A playlist the app saves, in the database (docs/adr/0005-sqlite-through-effect-sql.md). */
export interface Playlist extends PlaylistDraft {
  /** Stable across renames; names a playlist in RPC and the UI */
  id: string
  updatedAt?: number // epoch ms — set on create/update
  lastAppliedAt?: number // epoch ms — set when playlist is started
}

/** One playlist, by its id. */
export type PlaylistRef = { id: string }

// ── Rotation ───────────────────────────────────────────────────────────────

/** Where a rotation is: showing its next item, waiting for its next switch, or paused. */
export type RotationPhase = 'applying' | 'waiting' | 'paused'

/** A playlist running on one screen (docs/adr/0006-playlist-rotation-on-effect-fibers.md). */
export interface Rotation {
  screen: string
  playlistId: string
  /** The item shown, or being shown while applying. */
  wallpaperId: WallpaperKey
  phase: RotationPhase
  /** When the next switch is due, in epoch ms; while applying after a failed show, the next try. Null while paused. */
  dueAt: number | null
  /** Time left when paused. */
  remainingMs: number | null
  /** Where the item is in this cycle's play order, from 0, and how many items the cycle has. */
  position: number
  length: number
}

/** A playlist rotating on one screen, as the Playlists page, the status bar and the tray show it. */
export interface ActivePlaylist {
  /** The playlist's id. */
  id: string
  name: string
  screen: string
  /** The item showing, and its title when the library knows it. */
  wallpaperId: WallpaperKey
  title: string | null
  paused: boolean
  /** When the next switch is due, in epoch ms; null while paused or switching. */
  dueAt: number | null
  position: number
  length: number
}
