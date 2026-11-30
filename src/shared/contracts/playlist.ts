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

/** One playlist, by its id or, for a screen that remembers it, its name. */
export type PlaylistRef = { id: string } | { name: string }

/** A playlist in Steam's `config.json`, by name, its items by folder path. */
export interface SteamPlaylist {
  name: string
  items: string[]
  settings: Partial<PlaylistSettings> & Record<string, unknown>
}

// Steam Wallpaper Engine config.json structure
export interface SteamConfig {
  steamuser: {
    general: {
      playlists?: SteamPlaylist[]
    }
    wallpaperconfig?: {
      selectedwallpapers?: Record<string, { playlist?: SteamPlaylist }>
    }
  }
}
