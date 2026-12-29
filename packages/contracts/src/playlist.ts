import { Schema } from 'effect'
import { WallpaperKey } from './provider'
import { THEME_SCHEMES } from './theme'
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

// ── Day and night ──────────────────────────────────────────────────────────

export const DAY_NIGHT_SOURCE_OPTIONS = [
  { label: 'Set times', value: 'times' },
  { label: 'Sunrise and sunset', value: 'sun' },
  { label: 'System theme', value: 'theme' },
] as const
export type DayNightSource = (typeof DAY_NIGHT_SOURCE_OPTIONS)[number]['value']

/** Which of a day and night playlist's two lists plays. */
export type PlaylistHalf = 'day' | 'night'

/** Roughly where the user is, to tell when the sun rises and sets. */
export const GeoPoint = Schema.Struct({
  latitude: Schema.Finite.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  longitude: Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
})
export type GeoPoint = typeof GeoPoint.Type

/** A city to follow the sun over. */
export const Place = Schema.Struct({
  ...GeoPoint.fields,
  /** Such as `Springfield`. */
  city: Schema.String,
  /** What tells it from others of its name, such as `Illinois, United States`. */
  area: Schema.optionalKey(Schema.String),
})
export type Place = typeof Place.Type

const MinuteOfDay = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1439 }))

/** What makes a playlist play its own items by day and `items` here by night. */
export const DayNight = Schema.Struct({
  /** What tells day from night: `sunrise` and `sunset` below, the sun, or a light and a dark theme. */
  source: Schema.Literals(DAY_NIGHT_SOURCE_OPTIONS.map((o) => o.value)),
  /** When the day starts, in minutes after midnight, as Wallpaper Engine saves it. */
  sunrise: MinuteOfDay,
  /** When the night starts. */
  sunset: MinuteOfDay,
  /** Where the sun is followed; the city of the system's timezone when left out. */
  location: Schema.optionalKey(Place),
  /** The night's items in play order; the playlist's own `items` are the day's. */
  items: Schema.mutable(Schema.Array(PlaylistItem)),
})
export type DayNight = typeof DayNight.Type

/** The sun, as it needs no setup, with Wallpaper Engine's own times where no place is known. */
export const DEFAULT_DAY_NIGHT: DayNight = {
  source: 'sun',
  sunrise: 420,
  sunset: 1200,
  items: [],
}

/** A playlist as the editor saves it; the database gives it its id. */
export const PlaylistDraft = Schema.Struct({
  name: Schema.NonEmptyString,
  /** In play order. */
  items: Schema.mutable(Schema.Array(PlaylistItem)),
  settings: PlaylistSettings,
  /** Its trigger: the playlist starts by itself when the desktop switches to one of these themes. */
  startWhen: Schema.optionalKey(PlaylistWhen),
  /** Splits it into a day and a night list, which take turns and each keep their place. */
  dayNight: Schema.optionalKey(DayNight),
})
export type PlaylistDraft = typeof PlaylistDraft.Type

/** A playlist the app saves, in the database (docs/adr/0005-sqlite-through-effect-sql.md). */
export interface Playlist extends PlaylistDraft {
  /** Stable across renames; names a playlist in RPC and the UI */
  id: string
  /**
   * What it plays now, in play order: what the items of the list whose turn it is stand for with
   * the library and the desktop's theme as they are.
   */
  wallpapers: WallpaperKey[]
  /**
   * The list whose turn it is; always `day` for a playlist that is not split. While nothing of
   * one list can be shown, it is the other's turn.
   */
  half: PlaylistHalf
  /** What the items of the other list stand for; empty for a playlist that is not split. */
  resting: WallpaperKey[]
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
  /** The list the wallpaper is from; always `day` for a playlist that is not split. */
  half: PlaylistHalf
}

/** A rotation as the Playlists page and the status bar show it. */
export interface ActivePlaylist extends Pick<Rotation, 'screen' | 'wallpaperId' | 'paused'> {
  /** The playlist's id. */
  id: string
  name: string
  /** The list it plays, of a day and night playlist. */
  half?: PlaylistHalf
  /** The title of the wallpaper it shows, once the library has read it. */
  title: string | null
}
