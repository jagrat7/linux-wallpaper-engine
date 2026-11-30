import * as fs from 'node:fs'
import * as path from 'node:path'
import { Array as Arr, Clock, Effect, Option, Predicate, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { steamWallpaperKey } from '../../../shared/utils/wallpaper-key'
import type { Migrations } from './database'

// Rows per INSERT, well under SQLite's limit on bound values in one statement
const INSERT_BATCH = 500

/**
 * The app's schema, oldest first. See docs/adr/0005-sqlite-through-effect-sql.md.
 *
 * Ids are `<provider>:<id>`, such as `steam:3785631484`. Times are epoch ms.
 * JSON columns hold the shared contract types as text.
 *
 * An import reads one of the app's old JSON files from `oldFilesFolder` and
 * follows the ADR's rules for every import: ids come from the saved path, a key
 * that is not one is logged and skipped with a count, rows insert with
 * `ON CONFLICT DO NOTHING`, and a file that cannot be read fails the migration,
 * which writes nothing and runs again on the next launch. The file is never changed.
 */
export const appMigrations = (oldFilesFolder: string): Migrations => ({
  '0001_initial_schema': initialSchema,
  '0002_import_applied_history': importAppliedHistory(
    path.join(oldFilesFolder, 'active-wallpapers.json'),
  ),
  // A Steam Workshop download's id there; presets and other providers have none
  '0003_wallpaper_workshop_id': Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`ALTER TABLE wallpapers ADD COLUMN workshop_id TEXT`
  }),
  '0004_import_wallpaper_overrides': importWallpaperOverrides(
    path.join(oldFilesFolder, 'wallpaper-overrides.json'),
  ),
})

const initialSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  yield* sql`
      CREATE TABLE wallpapers (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        provider_item_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        type TEXT,
        title TEXT,
        author TEXT,
        age_rating TEXT,
        tags TEXT NOT NULL DEFAULT '[]',
        width INTEGER,
        height INTEGER,
        file_size INTEGER,
        path TEXT,
        thumbnail TEXT,
        preview TEXT,
        on_disk INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER,
        last_seen_at INTEGER,
        last_applied_at INTEGER,
        UNIQUE (provider, provider_item_id)
      ) STRICT
    `

  yield* sql`
      CREATE TABLE wallpaper_overrides (
        wallpaper_id TEXT PRIMARY KEY REFERENCES wallpapers (id) ON DELETE CASCADE,
        overrides TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT
    `

  yield* sql`
      CREATE TABLE compatibility (
        wallpaper_id TEXT PRIMARY KEY REFERENCES wallpapers (id) ON DELETE CASCADE,
        status TEXT NOT NULL,
        source TEXT NOT NULL,
        errors TEXT NOT NULL DEFAULT '[]',
        tested_at INTEGER NOT NULL
      ) STRICT
    `

  yield* sql`
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        delay REAL NOT NULL,
        time_unit TEXT NOT NULL,
        mode TEXT NOT NULL,
        play_order TEXT NOT NULL,
        update_on_pause INTEGER NOT NULL DEFAULT 0,
        video_sequence INTEGER NOT NULL DEFAULT 0,
        overrides TEXT,
        updated_at INTEGER NOT NULL,
        last_applied_at INTEGER
      ) STRICT
    `

  yield* sql`
      CREATE TABLE playlist_items (
        playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        wallpaper_id TEXT NOT NULL REFERENCES wallpapers (id),
        PRIMARY KEY (playlist_id, position)
      ) STRICT
    `
  yield* sql`CREATE INDEX playlist_items_wallpaper ON playlist_items (wallpaper_id)`

  yield* sql`
      CREATE TABLE screen_state (
        screen TEXT PRIMARY KEY,
        wallpaper_id TEXT NOT NULL REFERENCES wallpapers (id),
        playlist_id TEXT REFERENCES playlists (id) ON DELETE SET NULL,
        options TEXT NOT NULL DEFAULT '{}',
        paused INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) STRICT
    `
})

/**
 * `appliedHistory` from `active-wallpapers.json`, keyed by folder path, becomes
 * `wallpapers.last_applied_at`. A wallpaper not in the table yet gets a row with
 * only its id, kind and time, not on disk, which the next scan fills in.
 */
const importAppliedHistory = (file: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const saved = yield* readOldFile(file, ActiveWallpapersFile)
    const latest = new Map<string, number>()
    let skipped = 0

    for (const [savedPath, appliedAt] of Object.entries(saved?.appliedHistory ?? {})) {
      const key = steamWallpaperKey(savedPath)
      if (key === null || !Predicate.isNumber(appliedAt) || !Number.isFinite(appliedAt)) {
        yield* Effect.logWarning(
          `Not importing applied history for ${savedPath}: not a Steam wallpaper folder with a time`,
        )
        skipped++
        continue
      }
      latest.set(key, Math.max(latest.get(key) ?? 0, appliedAt))
    }

    const rows = [...latest].map(([key, appliedAt]) => ({
      id: key,
      provider: 'steam',
      provider_item_id: key.slice('steam:'.length),
      kind: 'wallpaper-engine',
      last_applied_at: appliedAt,
    }))
    for (const batch of Arr.chunksOf(rows, INSERT_BATCH)) {
      yield* sql`INSERT INTO wallpapers ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }

    yield* Effect.logInfo(`Imported applied history for ${rows.length} wallpapers from ${file}`)
    if (skipped > 0) {
      yield* Effect.logWarning(`Skipped ${skipped} applied history entries in ${file}`)
    }
  })

// The user's fields in one entry of `wallpaper-overrides.json`, as this release
// knows them. Spelled out rather than read from the shared contracts, so the
// import stays as it was released
const USER_OVERRIDE_FIELDS = [
  'volume',
  'audioProcessing',
  'scaling',
  'disableMouse',
  'disableParallax',
  'disableParticles',
  'customProperties',
] as const

// One entry of `wallpaper-overrides.json` as the app wrote it, user fields and scan fields together
const SavedOverrides = Schema.Struct({
  volume: Schema.optionalKey(Schema.Number),
  audioProcessing: Schema.optionalKey(Schema.Boolean),
  scaling: Schema.optionalKey(Schema.Literals(['default', 'fill', 'fit', 'stretch'])),
  disableMouse: Schema.optionalKey(Schema.Boolean),
  disableParallax: Schema.optionalKey(Schema.Boolean),
  disableParticles: Schema.optionalKey(Schema.Boolean),
  customProperties: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  compatibility: Schema.optionalKey(
    Schema.Literals(['perfect', 'minor', 'major', 'broken', 'unknown']),
  ),
  autoErrors: Schema.optionalKey(Schema.Array(Schema.String)),
  lastTested: Schema.optionalKey(Schema.Number),
})
const decodeSavedOverrides = Schema.decodeUnknownOption(SavedOverrides)

const WallpaperOverridesFile = Schema.Struct({
  overrides: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})

/**
 * `wallpaper-overrides.json`, keyed by folder path, held the user's overrides and
 * the compatibility result of each wallpaper in one record. The user's fields
 * become a `wallpaper_overrides` row, and `compatibility`, `autoErrors` and
 * `lastTested` a `compatibility` row: from a scan when `autoErrors` is there,
 * otherwise the user's mark. A wallpaper not in the table yet gets a row with
 * only its id and kind, not on disk, which the next scan fills in. When two
 * paths name one id, the later entry's overrides and the later test win.
 */
const importWallpaperOverrides = (file: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const saved = yield* readOldFile(file, WallpaperOverridesFile)
    const now = yield* Clock.currentTimeMillis
    const overrides = new Map<string, string>()
    const compatibility = new Map<
      string,
      { status: string; source: 'scan' | 'manual'; errors: string; tested_at: number }
    >()
    let skipped = 0

    for (const [savedPath, value] of Object.entries(saved?.overrides ?? {})) {
      const key = steamWallpaperKey(savedPath)
      const entry = decodeSavedOverrides(value)
      if (key === null || Option.isNone(entry)) {
        yield* Effect.logWarning(
          `Not importing the overrides of ${savedPath}: not a Steam wallpaper folder with overrides as the app saves them`,
        )
        skipped++
        continue
      }

      const user = Object.fromEntries(
        USER_OVERRIDE_FIELDS.flatMap((field) =>
          entry.value[field] === undefined ? [] : [[field, entry.value[field]]],
        ),
      )
      // The later entry wins, so one with none clears an earlier path's
      if (Object.keys(user).length > 0) overrides.set(key, JSON.stringify(user))
      else overrides.delete(key)

      const { compatibility: status, autoErrors, lastTested } = entry.value
      if (status === undefined) continue
      // An entry the app saved before it recorded when has no time; 0 says so
      const testedAt = Math.round(lastTested ?? 0)
      const before = compatibility.get(key)
      if (before && before.tested_at > testedAt) continue
      compatibility.set(key, {
        status,
        source: autoErrors === undefined ? 'manual' : 'scan',
        errors: JSON.stringify(autoErrors ?? []),
        tested_at: testedAt,
      })
    }

    const wallpapers = [...new Set([...overrides.keys(), ...compatibility.keys()])].map((key) => ({
      id: key,
      provider: 'steam',
      provider_item_id: key.slice('steam:'.length),
      kind: 'wallpaper-engine',
    }))
    for (const batch of Arr.chunksOf(wallpapers, INSERT_BATCH)) {
      yield* sql`INSERT INTO wallpapers ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }
    const overrideRows = [...overrides].map(([key, json]) => ({
      wallpaper_id: key,
      overrides: json,
      updated_at: now,
    }))
    for (const batch of Arr.chunksOf(overrideRows, INSERT_BATCH)) {
      yield* sql`INSERT INTO wallpaper_overrides ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }
    const compatibilityRows = [...compatibility].map(([key, row]) => ({
      wallpaper_id: key,
      ...row,
    }))
    for (const batch of Arr.chunksOf(compatibilityRows, INSERT_BATCH)) {
      yield* sql`INSERT INTO compatibility ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }

    yield* Effect.logInfo(
      `Imported overrides for ${overrideRows.length} and compatibility for ${compatibilityRows.length} wallpapers from ${file}`,
    )
    if (skipped > 0) {
      yield* Effect.logWarning(`Skipped ${skipped} wallpaper override entries in ${file}`)
    }
  })

const ActiveWallpapersFile = Schema.Struct({
  appliedHistory: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})

/** An old JSON file decoded with `schema`; undefined when there is no file. Fails when it cannot be read or decoded. */
const readOldFile = <S extends Schema.Top>(file: string, schema: S) =>
  Effect.gen(function* () {
    const text = yield* Effect.try({
      try: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : undefined),
      catch: (cause) => new Error(`Reading ${file} failed`, { cause }),
    })
    if (text === undefined) return undefined
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text).pipe(
      Effect.mapError(
        (cause) => new Error(`${file} is not a file this version can import`, { cause }),
      ),
    )
  })
