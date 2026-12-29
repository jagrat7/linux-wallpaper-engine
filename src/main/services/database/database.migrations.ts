import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Array as Arr, Clock, Effect, Option, Predicate, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { steamWallpaperKey } from '@wallpaperx/wallpaper-key'
import type { Imports, Migrations } from './database.types'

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
 *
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
  '0005_playlist_rotations': playlistRotations,
  '0006_playlist_rules': playlistRules,
  '0007_playlist_triggers': playlistTriggers,
  '0008_day_night_playlists': dayNightPlaylists,
})

/**
 * The app's imports that run after the migrations (see `Imports`): of files
 * another program owns, and of the app's own files whose rows need theirs.
 * Each follows the same rules as an import above, except that a file that
 * cannot be read leaves the import to the next launch instead of failing the
 * migrations. They run in this order.
 *
 * Steam's `config.json` is in a Steam library, so main passes the libraries it
 * knows as `steamLibraries`. With none, the playlist import finds nothing. With
 * null, as when finding them failed, it is left out and stays owed. The
 * saved screens come from `active-wallpapers.json` in `oldFilesFolder`, after the
 * playlists, so a screen's playlist name can become its id.
 */
export const appImports = (
  steamLibraries: readonly string[] | null,
  oldFilesFolder: string,
): Imports => ({
  ...(steamLibraries !== null && { steam_playlists: importPlaylists(steamLibraries) }),
  saved_screens: importScreens(path.join(oldFilesFolder, 'active-wallpapers.json')),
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
 * One row per screen a playlist rotates on, owned by the rotation service
 * (docs/adr/0006-playlist-rotation-on-effect-fibers.md). Every write raises
 * `revision`; `sequence` is the cycle's play order as JSON wallpaper ids, and
 * `position` the item shown or being applied. Deleting a playlist deletes its rotations.
 */
const playlistRotations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
      CREATE TABLE playlist_rotations (
        screen TEXT PRIMARY KEY,
        playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        sequence TEXT NOT NULL,
        position INTEGER NOT NULL,
        phase TEXT NOT NULL,
        due_at INTEGER,
        remaining_ms INTEGER,
        failures INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      ) STRICT
    `
  yield* sql`CREATE INDEX playlist_rotations_playlist ON playlist_rotations (playlist_id)`
})

/**
 * A playlist's item is a wallpaper or a rule
 * (docs/adr/0016-every-playlist-is-smart.md). `kind` says which, `wallpaper_id` is
 * set for a wallpaper only, and `plays_when` is JSON saying which desktop themes the
 * item plays with, or null for every one. SQLite cannot make a column nullable, so
 * the table is made again; no other table refers to it.
 */
const playlistRules = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
      CREATE TABLE playlist_items_with_rules (
        playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        kind TEXT NOT NULL DEFAULT 'wallpaper',
        wallpaper_id TEXT REFERENCES wallpapers (id),
        plays_when TEXT,
        PRIMARY KEY (playlist_id, position),
        CHECK ((kind = 'wallpaper') = (wallpaper_id IS NOT NULL))
      ) STRICT
    `
  yield* sql`
      INSERT INTO playlist_items_with_rules (playlist_id, position, wallpaper_id)
      SELECT playlist_id, position, wallpaper_id FROM playlist_items`
  yield* sql`DROP TABLE playlist_items`
  yield* sql`ALTER TABLE playlist_items_with_rules RENAME TO playlist_items`
  yield* sql`CREATE INDEX playlist_items_wallpaper ON playlist_items (wallpaper_id)`
})

/**
 * The desktop themes a playlist starts with by itself, as JSON or null, and the
 * theme the desktop had when the app last looked, so a switch made while the app
 * was closed is seen at the next launch.
 */
const playlistTriggers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE playlists ADD COLUMN start_when TEXT`
  yield* sql`
      CREATE TABLE seen_theme (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        name TEXT,
        scheme TEXT NOT NULL
      ) STRICT
    `
})

/**
 * A playlist with `day_night` (JSON, without its items) has two lists: its items marked `night`,
 * after the others in `position`, and the rest. A rotation plays the one `half` names, and keeps
 * its place in the other in `parked` (JSON, a sequence and position). An older release plays both as one.
 */
const dayNightPlaylists = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE playlists ADD COLUMN day_night TEXT`
  yield* sql`ALTER TABLE playlist_items ADD COLUMN night INTEGER NOT NULL DEFAULT 0`
  yield* sql`ALTER TABLE playlist_rotations ADD COLUMN half TEXT NOT NULL DEFAULT 'day'`
  yield* sql`ALTER TABLE playlist_rotations ADD COLUMN parked TEXT`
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
      // STRICT INTEGER columns take whole numbers only
      latest.set(key, Math.max(latest.get(key) ?? 0, Math.round(appliedAt)))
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

// Playlist settings as this release saves them, for an entry that leaves one
// out. Spelled out rather than read from the shared contracts, so the import
// stays as it was released
const DEFAULT_SETTINGS = {
  delay: 1,
  timeunit: 'seconds',
  mode: 'timer',
  order: 'sequential',
  updateonpause: false,
  videosequence: false,
}

// One playlist in Steam's `config.json`, as Wallpaper Engine and this app wrote
// it. Settings are kept as written; the playlist service checks them when it reads
const SteamPlaylist = Schema.Struct({
  name: Schema.NonEmptyString,
  items: Schema.Array(Schema.Unknown),
  settings: Schema.optional(
    Schema.Struct({
      delay: Schema.optionalKey(Schema.Finite),
      timeunit: Schema.optionalKey(Schema.String),
      mode: Schema.optionalKey(Schema.String),
      order: Schema.optionalKey(Schema.String),
      updateonpause: Schema.optionalKey(Schema.Boolean),
      videosequence: Schema.optionalKey(Schema.Boolean),
      overrides: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
  updatedAt: Schema.optionalKey(Schema.Finite),
  lastAppliedAt: Schema.optionalKey(Schema.Finite),
})
const decodeSteamPlaylist = Schema.decodeUnknownOption(SteamPlaylist)

const SteamConfigFile = Schema.Struct({
  steamuser: Schema.optional(
    Schema.Struct({
      general: Schema.optional(
        Schema.Struct({ playlists: Schema.optional(Schema.Array(Schema.Unknown)) }),
      ),
    }),
  ),
})

/**
 * The key of one playlist item in Steam's `config.json`: a Steam wallpaper
 * folder, or a file inside one. Wallpaper Engine under Proton writes Windows
 * paths, so a drive letter and backslashes are read as a path from the root.
 */
const steamItemKey = (item: unknown) => {
  if (!Predicate.isString(item)) return null
  const folder = item.replaceAll('\\', '/').replace(/^[A-Za-z]:\//, '/')
  return steamWallpaperKey(folder) ?? steamWallpaperKey(path.posix.dirname(folder))
}

type ImportedPlaylist = {
  id: string
  name: string
  delay: number
  time_unit: string
  mode: string
  play_order: string
  update_on_pause: number
  video_sequence: number
  overrides: string | null
  updated_at: number
  last_applied_at: number | null
}

/**
 * The playlists in Wallpaper Engine's `config.json` in a Steam library, keyed by name with items by folder
 * path, become `playlists` rows with a new id and their items `playlist_items`
 * rows in the same order. Settings and times are kept. An item whose wallpaper
 * is not in the table yet gets a row with only its id and kind, not on disk, so
 * it keeps its place until the user reinstalls it or removes it. An item that
 * names no Steam wallpaper, or a playlist not shaped as a playlist, is skipped
 * and counted; of two playlists with one name, the first is kept. A playlist
 * already in the table by name is left as it is, items included. A config
 * that is not JSON, or not shaped as one, fails the import, which leaves it to
 * the next launch.
 */
const importPlaylists = (steamLibraries: readonly string[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    // Wallpaper Engine's config in the first library that has one, as the backend finds it
    const file = yield* Effect.sync(
      () =>
        steamLibraries
          .map((library) => path.join(library, 'steamapps/common/wallpaper_engine/config.json'))
          .find((candidate) => fs.existsSync(candidate)) ?? null,
    )
    const saved = file === null ? undefined : yield* readOldFile(file, SteamConfigFile)
    const now = yield* Clock.currentTimeMillis
    const playlists = new Map<string, { row: ImportedPlaylist; items: string[] }>()
    let skippedPlaylists = 0
    let skippedItems = 0

    for (const value of saved?.steamuser?.general?.playlists ?? []) {
      const entry = decodeSteamPlaylist(value)
      if (Option.isNone(entry) || playlists.has(entry.value.name)) {
        yield* Effect.logWarning(
          'Not importing a playlist that is not shaped as one, or whose name came before:',
          value,
        )
        skippedPlaylists++
        continue
      }
      const { name, settings, updatedAt, lastAppliedAt } = entry.value
      const items: string[] = []
      for (const item of entry.value.items) {
        const key = steamItemKey(item)
        if (key === null) {
          yield* Effect.logWarning(
            `Not importing item ${String(item)} of playlist ${name}: not a Steam wallpaper folder`,
          )
          skippedItems++
          continue
        }
        items.push(key)
      }
      const merged = { ...DEFAULT_SETTINGS, ...settings }
      playlists.set(name, {
        items,
        row: {
          id: randomUUID(),
          name,
          delay: merged.delay,
          time_unit: merged.timeunit,
          mode: merged.mode,
          play_order: merged.order,
          update_on_pause: merged.updateonpause ? 1 : 0,
          video_sequence: merged.videosequence ? 1 : 0,
          overrides: settings?.overrides === undefined ? null : JSON.stringify(settings.overrides),
          // STRICT INTEGER columns take whole numbers only
          updated_at: Math.round(updatedAt ?? now),
          last_applied_at: lastAppliedAt === undefined ? null : Math.round(lastAppliedAt),
        },
      })
    }

    const rows = [...playlists.values()]
    const wallpapers = [...new Set(rows.flatMap(({ items }) => items))].map((key) => ({
      id: key,
      provider: 'steam',
      provider_item_id: key.slice('steam:'.length),
      kind: 'wallpaper-engine',
    }))
    for (const batch of Arr.chunksOf(wallpapers, INSERT_BATCH)) {
      yield* sql`INSERT INTO wallpapers ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }
    for (const batch of Arr.chunksOf(
      rows.map(({ row }) => row),
      INSERT_BATCH,
    )) {
      yield* sql`INSERT INTO playlists ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }

    // Items only for the playlists this run added: one already there by name keeps its own
    const added = new Set<string>()
    for (const batch of Arr.chunksOf(
      rows.map(({ row }) => row.id),
      INSERT_BATCH,
    )) {
      const found = yield* sql<{
        id: string
      }>`SELECT id FROM playlists WHERE id IN ${sql.in(batch)}`
      for (const { id } of found) added.add(id)
    }
    const itemRows = rows
      .filter(({ row }) => added.has(row.id))
      .flatMap(({ row, items }) =>
        items.map((key, position) => ({ playlist_id: row.id, position, wallpaper_id: key })),
      )
    for (const batch of Arr.chunksOf(itemRows, INSERT_BATCH)) {
      yield* sql`INSERT INTO playlist_items ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }

    if (file !== null) {
      yield* Effect.logInfo(
        `Imported ${added.size} playlists with ${itemRows.length} items from ${file}`,
      )
    }
    if (skippedPlaylists > 0) {
      yield* Effect.logWarning(`Skipped ${skippedPlaylists} playlists in ${file}`)
    }
    if (skippedItems > 0) {
      yield* Effect.logWarning(`Skipped ${skippedItems} playlist items in ${file}`)
    }
  })

const ActiveWallpapersFile = Schema.Struct({
  appliedHistory: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
})

// The screens in `active-wallpapers.json`, as this app's releases wrote them.
// Entries are checked one by one, so one that is not shaped right is skipped
const SavedScreensFile = Schema.Struct({
  activeWallpapers: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  activePlaylists: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  activePlaylist: Schema.optional(Schema.Unknown),
  pausedScreens: Schema.optional(Schema.Array(Schema.Unknown)),
})
const decodeScreenOptions = Schema.decodeUnknownOption(
  Schema.Struct({ backgroundId: Schema.String }),
)
const decodePlaylistOnScreen = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.String, screen: Schema.String }),
)

/**
 * The screens in `active-wallpapers.json` become `screen_state` rows: each
 * screen in `activeWallpapers` with its options as saved, its paused mark from
 * `pausedScreens`, and the playlist `activePlaylists` names for it, or the one
 * older versions saved under `activePlaylist`. A screen names its wallpaper by
 * the id its folder gives, which gets a row with only its id and kind, not on
 * disk, when the library has none. A playlist screen whose folder gives none
 * names its playlist's first item. The playlist name becomes the id of the
 * playlist with that name; when no playlist has it, as when `steam_playlists`
 * could not read Steam's config, the screen keeps only its wallpaper, as a
 * screen does when its playlist is deleted. A screen with no wallpaper to name,
 * or options not shaped as the app saves them, is logged and skipped with a
 * count. `screenGroups` is not read: the renderer owns which screens share a
 * backend (ADR 0003).
 */
const importScreens = (file: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const saved = yield* readOldFile(file, SavedScreensFile)
    const now = yield* Clock.currentTimeMillis
    const paused = new Set((saved?.pausedScreens ?? []).filter(Predicate.isString))
    const legacy = Option.getOrUndefined(decodePlaylistOnScreen(saved?.activePlaylist))
    const rows: {
      screen: string
      wallpaper_id: string
      playlist_id: string | null
      options: string
      paused: number
      updated_at: number
    }[] = []
    let skipped = 0
    let unnamed = 0

    for (const [screen, value] of Object.entries(saved?.activeWallpapers ?? {})) {
      const options = decodeScreenOptions(value)
      if (Option.isNone(options)) {
        yield* Effect.logWarning(
          `Not importing screen ${screen}: its options are not shaped as the app saves them`,
        )
        skipped++
        continue
      }
      const onScreen = Option.getOrUndefined(
        decodePlaylistOnScreen(saved?.activePlaylists?.[screen]),
      )
      const name = onScreen?.name ?? (legacy?.screen === screen ? legacy.name : undefined)
      const [playlist] =
        name === undefined
          ? []
          : yield* sql<{ id: string; first: string | null }>`
              SELECT id, (SELECT wallpaper_id FROM playlist_items
                WHERE playlist_id = playlists.id ORDER BY position LIMIT 1) AS first
              FROM playlists WHERE name = ${name}`
      if (name !== undefined && playlist === undefined) {
        yield* Effect.logWarning(
          `Screen ${screen} played playlist ${name}, which is not in the database; it keeps its wallpaper`,
        )
        unnamed++
      }
      const wallpaperId = steamWallpaperKey(options.value.backgroundId) ?? playlist?.first ?? null
      if (wallpaperId === null) {
        yield* Effect.logWarning(
          `Not importing screen ${screen}: ${options.value.backgroundId} is not a Steam wallpaper folder`,
        )
        skipped++
        continue
      }
      rows.push({
        screen,
        wallpaper_id: wallpaperId,
        playlist_id: playlist?.id ?? null,
        options: JSON.stringify(value),
        paused: paused.has(screen) ? 1 : 0,
        updated_at: now,
      })
    }

    const wallpapers = [...new Set(rows.map((row) => row.wallpaper_id))].map((key) => ({
      id: key,
      provider: 'steam',
      provider_item_id: key.slice('steam:'.length),
      kind: 'wallpaper-engine',
    }))
    for (const batch of Arr.chunksOf(wallpapers, INSERT_BATCH)) {
      yield* sql`INSERT INTO wallpapers ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }
    for (const batch of Arr.chunksOf(rows, INSERT_BATCH)) {
      yield* sql`INSERT INTO screen_state ${sql.insert(batch)} ON CONFLICT DO NOTHING`
    }

    if (saved !== undefined) yield* Effect.logInfo(`Imported ${rows.length} screens from ${file}`)
    if (skipped > 0) yield* Effect.logWarning(`Skipped ${skipped} screens in ${file}`)
    if (unnamed > 0) {
      yield* Effect.logWarning(`${unnamed} screens in ${file} lost a playlist no longer there`)
    }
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
