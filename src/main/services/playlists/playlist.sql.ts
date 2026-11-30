import { Array as Arr, Data, Effect, Option, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { WallpaperKey } from '../../../shared/contracts/provider'
import {
  DEFAULT_PLAYLIST_SETTINGS,
  PLAYLIST_MODE_VALUES,
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  type Playlist,
  type PlaylistDraft,
  type PlaylistRef,
  type PlaylistSettings,
} from '../../../shared/contracts/playlist'
import { EngineOverrides } from '../../../shared/contracts/wallpaper'

// ── The playlist service's tables ──────────────────────────────────────────
// Each playlist lives in `playlists`, and its items in order by wallpaper id in
// `playlist_items` (docs/adr/0005-sqlite-through-effect-sql.md). Rows become
// `Playlist` here and never leave this file. `wallpapers` belongs to the
// wallpaper service: this file only reads it, to check an item names a
// wallpaper and to find the folders to play.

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
})
const decodeRow = Schema.decodeUnknownOption(PlaylistRow)
const isWallpaperKey = Schema.is(WallpaperKey)

// `value` when it is one of `known`, else `fallback`. Kinds are checked here, not in SQL
const oneOf = <T extends string>(known: readonly T[], value: string, fallback: T): T =>
  known.find((option) => option === value) ?? fallback

// The overrides column, or none when it does not decode, so the backend never gets them
const decodeOverrides = Schema.decodeUnknownOption(Schema.fromJsonString(EngineOverrides))
function overridesOf(json: string | null): PlaylistSettings['overrides'] {
  return json === null ? undefined : Option.getOrUndefined(decodeOverrides(json))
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

    const items = new Map<string, WallpaperKey[]>()
    for (const batch of Arr.chunksOf(
      decoded.map((row) => row.id),
      BATCH,
    )) {
      const itemRows = yield* sql<{ playlist_id: string; wallpaper_id: string }>`
        SELECT playlist_id, wallpaper_id FROM playlist_items
        WHERE playlist_id IN ${sql.in(batch)} ORDER BY playlist_id, position`
      for (const { playlist_id, wallpaper_id } of itemRows) {
        if (!isWallpaperKey(wallpaper_id)) continue
        const list = items.get(playlist_id) ?? []
        list.push(wallpaper_id)
        items.set(playlist_id, list)
      }
    }

    return decoded.map((row): Playlist => ({
      id: row.id,
      name: row.name,
      items: items.get(row.id) ?? [],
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
    const rows =
      'id' in ref
        ? yield* sql`SELECT * FROM playlists WHERE id = ${ref.id}`
        : yield* sql`SELECT * FROM playlists WHERE name = ${ref.name}`
    return (yield* toPlaylists(rows))[0] ?? null
  })

/**
 * Saves `draft` as playlist `id`, adding it when `creating`, else replacing its
 * name, settings and items. Refuses a name another playlist has, an item that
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
      const wanted = [...new Set(draft.items)]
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

      const columns = { name: draft.name, ...toSettingsColumns(draft.settings), updated_at: at }
      if (creating) {
        yield* sql`INSERT INTO playlists ${sql.insert({ id, ...columns })}`
      } else {
        yield* sql`UPDATE playlists SET ${sql.update(columns)} WHERE id = ${id}`
      }
      return yield* writeItems(id, draft.items)
    })
    return yield* sql.withTransaction(save)
  })

// Replaces the items of playlist `id` with `items`, in that order
const writeItems = (id: string, items: readonly WallpaperKey[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM playlist_items WHERE playlist_id = ${id}`
    const rows = items.map((wallpaperId, position) => ({
      playlist_id: id,
      position,
      wallpaper_id: wallpaperId,
    }))
    for (const batch of Arr.chunksOf(rows, BATCH)) {
      yield* sql`INSERT INTO playlist_items ${sql.insert(batch)}`
    }
  })

/** Deletes playlist `id` and its items. Resolves to whether there was one. */
export const deletePlaylist = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const deleted = yield* sql`DELETE FROM playlists WHERE id = ${id} RETURNING id`
    return deleted.length > 0
  })

/**
 * Records that playlist `id` started `at`, and saves its items in the order
 * `reorder` gives them, in one transaction. Leaves when it was last edited alone.
 */
export const stampStarted = (
  id: string,
  at: number,
  reorder: (items: WallpaperKey[], settings: PlaylistSettings) => WallpaperKey[],
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const stamp = Effect.gen(function* () {
      const playlist = yield* findPlaylist({ id })
      if (playlist === null) return
      const items = reorder(playlist.items, playlist.settings)
      if (items !== playlist.items) yield* writeItems(id, items)
      yield* sql`UPDATE playlists SET last_applied_at = ${Math.round(at)} WHERE id = ${id}`
    })
    yield* sql.withTransaction(stamp)
  })

/**
 * The folders of playlist `id`'s wallpapers that are on disk, in play order.
 * An item whose files are gone is left out, as the backend cannot play it.
 */
export const playableFolders = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ path: string }>`
      SELECT w.path FROM playlist_items i JOIN wallpapers w ON w.id = i.wallpaper_id
      WHERE i.playlist_id = ${id} AND w.on_disk = 1 AND w.path IS NOT NULL
      ORDER BY i.position`
    return rows.map((row) => row.path)
  })
