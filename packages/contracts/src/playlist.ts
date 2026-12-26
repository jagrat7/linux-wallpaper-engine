import { Schema } from 'effect'
import { WallpaperKey } from './provider'
import { THEME_SCHEMES, type SystemTheme } from './theme'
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

/** Some of the desktop's themes: those that every part that is set matches, so every theme when none is. */
export const PlaylistWhen = Schema.Struct({
  scheme: Schema.optionalKey(Schema.Literals(THEME_SCHEMES)),
  /** One of these, by name (`SystemTheme.name`). */
  themes: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
})
export type PlaylistWhen = typeof PlaylistWhen.Type

/** Whether `theme` is one of the themes `when` names; left out, it names every one. */
export const matchesTheme = (
  when: PlaylistWhen | undefined,
  theme: Pick<SystemTheme, 'scheme' | 'name'>,
): boolean =>
  (when?.scheme === undefined || when.scheme === theme.scheme) &&
  (when?.themes === undefined || (theme.name !== null && when.themes.includes(theme.name)))

/**
 * One line of a playlist: a wallpaper, or a rule that stands for whichever
 * wallpapers it finds now. See docs/adr/0016-every-playlist-is-smart.md.
 */
export const PlaylistItem = Schema.Union([
  /** One wallpaper. While its files are gone it keeps its place, so the user can reinstall it. */
  Schema.Struct({
    kind: Schema.Literal('wallpaper'),
    id: WallpaperKey,
    when: Schema.optionalKey(PlaylistWhen),
  }),
  /** The wallpapers the desktop's current theme comes with, by file name, less those the playlist names itself. */
  Schema.Struct({
    kind: Schema.Literal('theme'),
    when: Schema.optionalKey(PlaylistWhen),
  }),
])
export type PlaylistItem = typeof PlaylistItem.Type

/** Whether what `items` stand for changes with the desktop's theme. */
export const followsTheme = (items: readonly PlaylistItem[]): boolean =>
  items.some((item) => item.kind === 'theme' || item.when !== undefined)

/** A playlist as the editor saves it; the database gives it its id. */
export const PlaylistDraft = Schema.Struct({
  name: Schema.NonEmptyString,
  /** In play order. */
  items: Schema.mutable(Schema.Array(PlaylistItem)),
  settings: PlaylistSettings,
  /** Its trigger: the playlist starts by itself when the desktop switches to one of these themes. */
  startWhen: Schema.optionalKey(PlaylistWhen),
})
export type PlaylistDraft = typeof PlaylistDraft.Type

/** A playlist the app saves, in the database (docs/adr/0005-sqlite-through-effect-sql.md). */
export interface Playlist extends PlaylistDraft {
  /** Stable across renames; names a playlist in RPC and the UI */
  id: string
  /** What its items stand for with the library and the desktop's theme as they are now, in play order. */
  wallpapers: WallpaperKey[]
  updatedAt?: number // epoch ms — set on create/update
  lastAppliedAt?: number // epoch ms — set when playlist is started
}

/** One playlist, by its id. */
export type PlaylistRef = { id: string }

// ── Rotation ───────────────────────────────────────────────────────────────

/** A playlist running on one screen (docs/adr/0006-playlist-rotation-on-effect-fibers.md). */
export interface Rotation {
  screen: string
  playlistId: string
  /** The wallpaper it shows, or is about to while it switches. */
  wallpaperId: WallpaperKey
  paused: boolean
}

/** A rotation as the Playlists page and the status bar show it. */
export interface ActivePlaylist extends Pick<Rotation, 'screen' | 'wallpaperId' | 'paused'> {
  /** The playlist's id. */
  id: string
  name: string
  /** The title of the wallpaper it shows, once the library has read it. */
  title: string | null
}
