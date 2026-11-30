import { Array as Arr, Effect, Option, Predicate, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { PROVIDER_IDS, type ProviderId } from '../../../shared/contracts/provider'
import {
  AGE_RATING_VALUES,
  WALLPAPER_KINDS,
  WALLPAPER_TYPE_OPTIONS,
  type Wallpaper,
} from '../../../shared/contracts/wallpaper'
import { steamWallpaperKey, wallpaperKey } from '../../../shared/utils/wallpaper-key'

// ── The wallpaper service's tables ─────────────────────────────────────────
// The library lives in `wallpapers` (docs/adr/0005-sqlite-through-effect-sql.md).
// Rows become `Wallpaper` here and never leave this file.

// Rows per statement, well under SQLite's limit on bound values in one statement
const BATCH = 500

// The columns a scan writes. The rest belong to the app: on_disk, last_seen_at, last_applied_at
const SCANNED_COLUMNS = [
  'kind',
  'workshop_id',
  'type',
  'title',
  'author',
  'age_rating',
  'tags',
  'width',
  'height',
  'file_size',
  'path',
  'thumbnail',
  'preview',
  'added_at',
] as const

type ScannedRow = { id: string; provider: ProviderId; provider_item_id: string } & Record<
  (typeof SCANNED_COLUMNS)[number],
  string | number | null
>

type SavedRow = ScannedRow & { on_disk: number }

// A row a scan has filled in. Kinds and types are checked here, not in SQL
const WallpaperRow = Schema.Struct({
  provider: Schema.Literals(PROVIDER_IDS),
  provider_item_id: Schema.String,
  kind: Schema.Literals(WALLPAPER_KINDS),
  workshop_id: Schema.NullOr(Schema.String),
  type: Schema.Literals(WALLPAPER_TYPE_OPTIONS.map((option) => option.value)),
  title: Schema.String,
  author: Schema.String,
  age_rating: Schema.NullOr(Schema.Literals(AGE_RATING_VALUES)),
  tags: Schema.fromJsonString(Schema.Array(Schema.String)),
  width: Schema.Number,
  height: Schema.Number,
  file_size: Schema.Number,
  path: Schema.String,
  thumbnail: Schema.String,
  preview: Schema.NullOr(Schema.String),
  on_disk: Schema.Number,
  added_at: Schema.Number,
  last_applied_at: Schema.NullOr(Schema.Number),
})
const decodeRow = Schema.decodeUnknownOption(WallpaperRow)

const asText = (value: unknown): string => (Predicate.isString(value) ? value : String(value))

/**
 * The columns a scan writes for `wallpaper`. A provider fills text from files it
 * does not control, so text is made a string and tags keep only strings; STRICT
 * INTEGER columns take whole numbers only.
 */
function toRow(wallpaper: Wallpaper): ScannedRow {
  return {
    id: wallpaperKey(wallpaper.provider, wallpaper.id),
    provider: wallpaper.provider,
    provider_item_id: wallpaper.id,
    kind: wallpaper.kind,
    workshop_id: wallpaper.workshopId ?? null,
    type: wallpaper.type,
    title: asText(wallpaper.title),
    author: asText(wallpaper.author),
    age_rating: wallpaper.ageRating ?? null,
    tags: JSON.stringify(
      Array.isArray(wallpaper.tags) ? wallpaper.tags.filter(Predicate.isString) : [],
    ),
    width: Math.round(wallpaper.resolution.width) || 0,
    height: Math.round(wallpaper.resolution.height) || 0,
    file_size: Math.round(wallpaper.fileSize) || 0,
    path: wallpaper.path,
    thumbnail: wallpaper.thumbnail,
    preview: wallpaper.previewUrl ?? null,
    added_at: Math.round(wallpaper.dateAdded) || 0,
  }
}

/** The wallpapers in `rows` a scan has filled in. Logs and leaves out a row that does not decode. */
const toWallpapers = (rows: ReadonlyArray<unknown>) =>
  Effect.gen(function* () {
    const wallpapers: Wallpaper[] = []
    for (const raw of rows) {
      const decoded = decodeRow(raw)
      if (Option.isNone(decoded)) {
        yield* Effect.logWarning('Leaving out a library row that does not decode:', raw)
        continue
      }
      const row = decoded.value
      wallpapers.push({
        id: row.provider_item_id,
        provider: row.provider,
        kind: row.kind,
        ...(row.workshop_id !== null && { workshopId: row.workshop_id }),
        title: row.title,
        author: row.author,
        ...(row.age_rating !== null && { ageRating: row.age_rating }),
        type: row.type,
        thumbnail: row.thumbnail,
        ...(row.preview !== null && { previewUrl: row.preview }),
        resolution: { width: row.width, height: row.height },
        fileSize: row.file_size,
        dateAdded: row.added_at,
        tags: [...row.tags],
        installed: row.on_disk === 1,
        path: row.path,
        ...(row.last_applied_at !== null && { lastAppliedAt: row.last_applied_at }),
      })
    }
    return wallpapers
  })

/** The library: every wallpaper on disk, as the last scan of each provider saw it. */
export const libraryOnDisk = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  return yield* toWallpapers(yield* sql`SELECT * FROM wallpapers WHERE on_disk = 1`)
})

/** The wallpapers saved at `paths`, on disk or not, that a scan has filled in. */
export const wallpapersAt = (paths: readonly string[]) =>
  Effect.gen(function* () {
    if (paths.length === 0) return []
    const sql = yield* SqlClient.SqlClient
    return yield* toWallpapers(
      yield* sql`SELECT * FROM wallpapers WHERE title IS NOT NULL AND path IN ${sql.in(paths)}`,
    )
  })

/**
 * Saves what each provider's scan found, in one transaction. A scan speaks for
 * its own provider's wallpapers only and leaves out any other. A wallpaper is
 * added or updated with `on_disk` 1; one of that provider's that the scan no
 * longer finds turns `on_disk` 0 and keeps its row. History stays as it was.
 * Resolves to how many rows changed, not counting `last_seen_at`.
 */
export const saveScans = (
  scans: ReadonlyArray<{ provider: ProviderId; wallpapers: readonly Wallpaper[] }>,
  now: number,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const updateScanned = sql.literal(
      [...SCANNED_COLUMNS, 'last_seen_at']
        .map((column) => `${column} = excluded.${column}`)
        .join(', '),
    )

    const save = Effect.gen(function* () {
      let changed = 0
      for (const { provider, wallpapers } of scans) {
        const saved = new Map(
          (yield* sql<SavedRow>`SELECT * FROM wallpapers WHERE provider = ${provider}`).map(
            (row) => [row.id, row],
          ),
        )
        const found = new Map(
          wallpapers
            .filter((wallpaper) => wallpaper.provider === provider)
            .map(toRow)
            .map((row) => [row.id, row]),
        )

        const updated = [...found.values()].filter((row) => {
          const before = saved.get(row.id)
          return (
            !before ||
            before.on_disk !== 1 ||
            SCANNED_COLUMNS.some((column) => before[column] !== row[column])
          )
        })
        for (const batch of Arr.chunksOf(updated, BATCH)) {
          const rows = Arr.map(batch, (row) => ({ ...row, on_disk: 1, last_seen_at: now }))
          yield* sql`INSERT INTO wallpapers ${sql.insert(rows)}
            ON CONFLICT (id) DO UPDATE SET on_disk = 1, ${updateScanned}`
        }

        const gone = [...saved.values()]
          .filter((row) => row.on_disk === 1 && !found.has(row.id))
          .map((row) => row.id)
        for (const batch of Arr.chunksOf(gone, BATCH)) {
          yield* sql`UPDATE wallpapers SET on_disk = 0 WHERE id IN ${sql.in(batch)}`
        }

        yield* sql`UPDATE wallpapers SET last_seen_at = ${now} WHERE provider = ${provider} AND on_disk = 1`
        changed += updated.length + gone.length
      }
      return changed
    })

    return yield* sql.withTransaction(save)
  })

/**
 * Records that the wallpaper at `wallpaperPath` was applied `at`. A Steam folder
 * no scan has saved yet, such as one applied from Workshop right after it
 * downloaded, gets a row with only its id, kind and time, which the next scan
 * fills in. Resolves to false when the path names no wallpaper the app can key.
 */
export const stampApplied = (wallpaperPath: string, at: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const stamped =
      yield* sql`UPDATE wallpapers SET last_applied_at = ${at} WHERE path = ${wallpaperPath} RETURNING id`
    if (stamped.length > 0) return true

    const key = steamWallpaperKey(wallpaperPath)
    if (key === null) return false
    const row = {
      id: key,
      provider: 'steam',
      provider_item_id: key.slice('steam:'.length),
      kind: 'wallpaper-engine',
      last_applied_at: at,
    }
    yield* sql`INSERT INTO wallpapers ${sql.insert(row)}
      ON CONFLICT (id) DO UPDATE SET last_applied_at = excluded.last_applied_at`
    return true
  })
