import { Array as Arr, Data, Effect, Option, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  DayNight,
  DEFAULT_PLAYLIST_SETTINGS,
  PLAYLIST_MODE_VALUES,
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  PlaylistItem,
  PlaylistWhen,
  type Playlist,
  type PlaylistDraft,
  type PlaylistRef,
  type PlaylistSettings,
} from '@wallpaperx/contracts/playlist'
import { EngineOverrides } from '@wallpaperx/contracts/wallpaper'

// ── The playlist service's tables ──────────────────────────────────────────
// Each playlist lives in `playlists`, and its items in order in `playlist_items`:
// a wallpaper by id, or a rule by its kind
// (docs/adr/0005-sqlite-through-effect-sql.md, docs/adr/0016-every-playlist-is-smart.md).
// Rows become `SavedPlaylist` here and never leave this file. `wallpapers` belongs
// to the providers: this file only reads it, to check an item names a wallpaper and
// to find the ones the desktop's themes come with.

// Rows per statement, well under SQLite's limit on bound values in one statement
const BATCH = 500

/** Why a write was refused, in words the editor shows. */
export class PlaylistRejected extends Data.TaggedError('PlaylistRejected')<{ message: string }> {}

const PlaylistRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  delay: Schema.Number,
  time_unit: Schema.String,
  mode: Schema.String,
  play_order: Schema.String,
  update_on_pause: Schema.Number,
  video_sequence: Schema.Number,
  overrides: Schema.NullOr(Schema.String),
  updated_at: Schema.Number,
  last_applied_at: Schema.NullOr(Schema.Number),
  start_when: Schema.NullOr(Schema.String),
  day_night: Schema.NullOr(Schema.String),
})
const decodeRow = Schema.decodeUnknownOption(PlaylistRow)

/** A playlist as its rows hold it: what its items stand for now is worked out when it is read. */
export type SavedPlaylist = Omit<Playlist, 'wallpapers' | 'half' | 'resting'>

const ItemRow = Schema.Struct({
  kind: Schema.String,
  wallpaper_id: Schema.NullOr(Schema.String),
  plays_when: Schema.NullOr(Schema.fromJsonString(Schema.Unknown)),
})
const decodeItem = Schema.decodeUnknownOption(PlaylistItem)

/** `raw` as an item, or undefined when this version does not know its kind or cannot read it. */
const toItem = (raw: unknown): PlaylistItem | undefined =>
  Option.getOrUndefined(
    Option.flatMap(Schema.decodeUnknownOption(ItemRow)(raw), ({ kind, wallpaper_id, plays_when }) =>
      decodeItem({
        kind,
        ...(wallpaper_id !== null && { id: wallpaper_id }),
        ...(plays_when !== null && { when: plays_when }),
      }),
    ),
  )

// `value` when it is one of `known`, else `fallback`. Kinds are checked here, not in SQL
const oneOf = <T extends string>(known: readonly T[], value: string, fallback: T): T =>
  known.find((option) => option === value) ?? fallback

// The overrides column, or none when it does not decode, so the backend never gets them
const decodeOverrides = Schema.decodeUnknownOption(Schema.fromJsonString(EngineOverrides))
function overridesOf(json: string | null): PlaylistSettings['overrides'] {
  return json === null ? undefined : Option.getOrUndefined(decodeOverrides(json))
}

// The trigger, or none when it does not decode, so a playlist never starts with a theme nobody chose
const decodeWhen = Schema.decodeUnknownOption(Schema.fromJsonString(PlaylistWhen))
function startWhenOf(json: string | null): Playlist['startWhen'] {
  return json === null ? undefined : Option.getOrUndefined(decodeWhen(json))
}

// How a playlist is split into day and night, or not at all when it does not decode. Its night
// items are rows of `playlist_items`, so a wallpaper stays known while a playlist names it
const { items: _items, ...dayNightFields } = DayNight.fields
const decodeDayNight = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct(dayNightFields)),
)
// A split that does not decode plays both lists as one, so no item is lost from the playlist
const listsOf = (json: string | null, items: PlaylistItem[], night: PlaylistItem[]) => {
  const split = json === null ? undefined : Option.getOrUndefined(decodeDayNight(json))
  return split ? { items, dayNight: { ...split, items: night } } : { items: [...items, ...night] }
}
const dayNightColumn = (dayNight: DayNight | undefined): string | null => {
  if (!dayNight) return null
  const { items: _night, ...split } = dayNight
  return JSON.stringify(split)
}

function toSettingsColumns(settings: PlaylistSettings) {
  return {
    delay: settings.delay,
    time_unit: settings.timeunit,
    mode: settings.mode,
    play_order: settings.order,
    update_on_pause: settings.updateonpause ? 1 : 0,
    video_sequence: settings.videosequence ? 1 : 0,
    overrides: settings.overrides === undefined ? null : JSON.stringify(settings.overrides),
  }
}

/** Playlists from `rows`, each with its items in order. Logs and leaves out a row that does not decode. */
const toPlaylists = (rows: ReadonlyArray<unknown>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const decoded: (typeof PlaylistRow.Type)[] = []
    for (const raw of rows) {
      const row = decodeRow(raw)
      if (Option.isNone(row)) {
        yield* Effect.logWarning('Leaving out a playlist row that does not decode:', raw)
        continue
      }
      decoded.push(row.value)
    }
    if (decoded.length === 0) return []

    const items = new Map<string, PlaylistItem[]>()
    const nights = new Map<string, PlaylistItem[]>()
    for (const batch of Arr.chunksOf(
      decoded.map((row) => row.id),
      BATCH,
    )) {
      const itemRows = yield* sql<{ playlist_id: string; night: number }>`
        SELECT playlist_id, kind, wallpaper_id, plays_when, night FROM playlist_items
        WHERE playlist_id IN ${sql.in(batch)} ORDER BY playlist_id, position`
      for (const row of itemRows) {
        const item = toItem(row)
        if (!item) {
          yield* Effect.logWarning('Leaving out a playlist item that does not decode:', row)
          continue
        }
        const lists = row.night === 1 ? nights : items
        const list = lists.get(row.playlist_id) ?? []
        list.push(item)
        lists.set(row.playlist_id, list)
      }
    }

    return decoded.map((row): SavedPlaylist => ({
      id: row.id,
      name: row.name,
      ...listsOf(row.day_night, items.get(row.id) ?? [], nights.get(row.id) ?? []),
      settings: {
        delay: row.delay,
        timeunit: oneOf(
          PLAYLIST_TIME_UNIT_VALUES,
          row.time_unit,
          DEFAULT_PLAYLIST_SETTINGS.timeunit,
        ),
        mode: oneOf(PLAYLIST_MODE_VALUES, row.mode, DEFAULT_PLAYLIST_SETTINGS.mode),
        order: oneOf(PLAYLIST_ORDER_VALUES, row.play_order, DEFAULT_PLAYLIST_SETTINGS.order),
        updateonpause: row.update_on_pause === 1,
        videosequence: row.video_sequence === 1,
        ...(overridesOf(row.overrides) && { overrides: overridesOf(row.overrides) }),
      },
      ...(startWhenOf(row.start_when) && { startWhen: startWhenOf(row.start_when) }),
      updatedAt: row.updated_at,
      ...(row.last_applied_at !== null && { lastAppliedAt: row.last_applied_at }),
    }))
  })

/** Every playlist, by name. */
export const allPlaylists = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  return yield* toPlaylists(yield* sql`SELECT * FROM playlists ORDER BY name`)
})

/** The playlist `ref` names, or null when there is none. */
export const findPlaylist = (ref: PlaylistRef) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql`SELECT * FROM playlists WHERE id = ${ref.id}`
    return (yield* toPlaylists(rows))[0] ?? null
  })

/**
 * Saves `draft` as playlist `id`, adding it when `creating`, else replacing its
 * name, settings, trigger and items. Refuses a name another playlist has, an item that
 * names no wallpaper the library knows, and an update to a playlist that is gone.
 */
export const savePlaylist = (id: string, draft: PlaylistDraft, at: number, creating: boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const save = Effect.gen(function* () {
      if (!creating) {
        const found = yield* sql`SELECT 1 FROM playlists WHERE id = ${id}`
        if (found.length === 0)
          return yield* new PlaylistRejected({ message: 'Playlist not found' })
      }
      const taken = yield* sql`SELECT 1 FROM playlists WHERE name = ${draft.name} AND id != ${id}`
      if (taken.length > 0) {
        return yield* new PlaylistRejected({
          message: 'A playlist with this name already exists',
        })
      }
      const wanted = [
        ...new Set(
          [...draft.items, ...(draft.dayNight?.items ?? [])].flatMap((item) =>
            item.kind === 'wallpaper' ? item.id : [],
          ),
        ),
      ]
      const known = new Set<string>()
      for (const batch of Arr.chunksOf(wanted, BATCH)) {
        const rows = yield* sql<{
          id: string
        }>`SELECT id FROM wallpapers WHERE id IN ${sql.in(batch)}`
        for (const row of rows) known.add(row.id)
      }
      const unknown = wanted.find((item) => !known.has(item))
      if (unknown !== undefined) {
        return yield* new PlaylistRejected({ message: `Wallpaper not in the library: ${unknown}` })
      }

      const columns = {
        name: draft.name,
        ...toSettingsColumns(draft.settings),
        start_when: draft.startWhen ? JSON.stringify(draft.startWhen) : null,
        day_night: dayNightColumn(draft.dayNight),
        updated_at: at,
      }
      if (creating) {
        yield* sql`INSERT INTO playlists ${sql.insert({ id, ...columns })}`
      } else {
        yield* sql`UPDATE playlists SET ${sql.update(columns)} WHERE id = ${id}`
      }
      return yield* writeItems(id, draft)
    })
    return yield* sql.withTransaction(save)
  })

// Replaces the items of playlist `id` with those of `draft` in order, the night's after the day's
const writeItems = (id: string, { items, dayNight }: PlaylistDraft) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM playlist_items WHERE playlist_id = ${id}`
    const rows = [...items, ...(dayNight?.items ?? [])].map((item, position) => ({
      playlist_id: id,
      position,
      kind: item.kind,
      wallpaper_id: item.kind === 'wallpaper' ? item.id : null,
      plays_when: item.when ? JSON.stringify(item.when) : null,
      night: position < items.length ? 0 : 1,
    }))
    for (const batch of Arr.chunksOf(rows, BATCH)) {
      yield* sql`INSERT INTO playlist_items ${sql.insert(batch)}`
    }
  })

/** Every wallpaper the desktop's themes come with that is on disk, by id, which starts with its theme's name. */
export const themeWallpapers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ id: WallpaperKey }>`
    SELECT id FROM wallpapers WHERE provider = 'theme' AND on_disk = 1 ORDER BY id`
  return rows.map((row) => row.id)
})

/** Where the wallpapers among `ids` that the last scan found are on disk. */
export const pathsOnDisk = (ids: readonly WallpaperKey[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const paths: string[] = []
    for (const batch of Arr.chunksOf(ids, BATCH)) {
      const rows = yield* sql<{ path: string }>`
        SELECT path FROM wallpapers
        WHERE id IN ${sql.in(batch)} AND on_disk = 1 AND path IS NOT NULL`
      paths.push(...rows.map((row) => row.path))
    }
    return paths
  })

/** Deletes playlist `id` and its items. Resolves to whether there was one. */
export const deletePlaylist = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const deleted = yield* sql`DELETE FROM playlists WHERE id = ${id} RETURNING id`
    return deleted.length > 0
  })

/** Records that playlist `id` started `at`. Leaves when it was last edited, and its items, alone. */
export const stampStarted = (id: string, at: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`UPDATE playlists SET last_applied_at = ${Math.round(at)} WHERE id = ${id}`
  })
