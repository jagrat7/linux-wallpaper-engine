import { Effect, Option, Predicate, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { PROVIDER_IDS } from '../../../shared/contracts/provider'
import type { ApplyWallpaperOptions } from '../../../shared/contracts/wallpaper'
import type { SavedScreen } from './supervisor.types'

// ── The supervisor's table ─────────────────────────────────────────────────
// What each screen shows lives in `screen_state`, one row per screen: its
// wallpaper by id, its playlist by id if it plays one, the options it was
// started with and its paused mark (docs/adr/0005-sqlite-through-effect-sql.md).
// Rows become `ScreenItem` here and never leave this file. `wallpapers` and
// `playlists` belong to the wallpaper and playlist services: this file only
// reads them, to check a screen names rows that are there.

const ScreenRow = Schema.Struct({
  screen: Schema.String,
  wallpaper_id: Schema.TemplateLiteral([Schema.Literals(PROVIDER_IDS), ':', Schema.String]),
  playlist_id: Schema.NullOr(Schema.String),
  options: Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
  paused: Schema.Number,
  kind: Schema.String,
  path: Schema.NullOr(Schema.String),
})
const decodeRow = Schema.decodeUnknownOption(ScreenRow)

/**
 * Every saved screen. A screen is started from its wallpaper's folder as the
 * library saved it last, so a moved library still restores; the saved folder
 * stands in when no scan has saved one. Logs and leaves out a row that does not
 * decode, or whose wallpaper is of a kind no screen item shows.
 */
export const savedScreens = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`
    SELECT s.screen, s.wallpaper_id, s.playlist_id, s.options, s.paused, w.kind, w.path
    FROM screen_state s JOIN wallpapers w ON w.id = s.wallpaper_id
    ORDER BY s.screen`
  const screens = new Map<string, SavedScreen>()
  for (const raw of rows) {
    const decoded = decodeRow(raw)
    const row = Option.getOrUndefined(decoded)
    const backgroundId = row?.path ?? row?.options.backgroundId
    if (row === undefined || row.kind !== 'wallpaper-engine' || !Predicate.isString(backgroundId)) {
      yield* Effect.logWarning('Leaving out a saved screen that does not decode:', raw)
      continue
    }
    const options = { ...row.options, backgroundId } as ApplyWallpaperOptions
    screens.set(row.screen, {
      item: {
        kind: 'wallpaper-engine',
        wallpaperId: row.wallpaper_id,
        options,
        ...(row.playlist_id !== null && { playlistId: row.playlist_id }),
      },
      paused: row.paused === 1,
    })
  }
  return screens
})

/**
 * Replaces the saved screens with `screens`, in one transaction. A playlist that
 * is gone is saved as none, so the screen comes back on its wallpaper. A screen
 * whose wallpaper the library has no row for cannot be saved; it is logged and
 * left out. Resolves to how many were left out.
 */
export const saveScreens = (screens: ReadonlyMap<string, SavedScreen>, at: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const save = Effect.gen(function* () {
      yield* sql`DELETE FROM screen_state`
      let skipped = 0
      for (const [screen, { item, paused }] of screens) {
        const inserted = yield* sql`
          INSERT INTO screen_state (screen, wallpaper_id, playlist_id, options, paused, updated_at)
          SELECT ${screen}, id, (SELECT id FROM playlists WHERE id = ${item.playlistId ?? null}),
            ${JSON.stringify(item.options)}, ${paused ? 1 : 0}, ${Math.round(at)}
          FROM wallpapers WHERE id = ${item.wallpaperId}
          RETURNING screen`
        if (inserted.length > 0) continue
        yield* Effect.logWarning(
          `Not saving screen ${screen}: the library has no row for ${item.wallpaperId}`,
        )
        skipped++
      }
      return skipped
    })
    return yield* sql.withTransaction(save)
  })
