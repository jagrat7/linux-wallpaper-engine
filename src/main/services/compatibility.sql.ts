import { Effect, Option, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  COMPATIBILITY_CONFIG,
  COMPATIBILITY_SOURCES,
  COMPATIBILITY_STATUSES,
  type CompatibilityResult,
  type CompatibilityStatus,
} from '../../shared/contracts/compatibility'
import { PROVIDER_IDS, type WallpaperKey } from '../../shared/contracts/provider'
import { steamWallpaperKey } from '../../shared/utils/wallpaper-key'

// ── The compatibility service's table ──────────────────────────────────────
// What each wallpaper's runs showed, or the user marked, lives in `compatibility`
// (docs/adr/0005-sqlite-through-effect-sql.md). Rows become `CompatibilityResult`
// here and never leave this file. `wallpapers` belongs to the wallpaper service:
// this file only reads it, to find a wallpaper's id from its folder.

// Statuses and sources are checked here, not in SQL
const CompatibilityRow = Schema.Struct({
  wallpaper_id: Schema.TemplateLiteral([Schema.Literals(PROVIDER_IDS), ':', Schema.String]),
  status: Schema.Literals(COMPATIBILITY_STATUSES),
  source: Schema.Literals(COMPATIBILITY_SOURCES),
  errors: Schema.fromJsonString(Schema.Array(Schema.String)),
  tested_at: Schema.Number,
})
const decodeRow = Schema.decodeUnknownOption(CompatibilityRow)

/** Every wallpaper's result, most recently tested first. Logs and leaves out a row that does not decode. */
export const compatibilityResults = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql`SELECT * FROM compatibility ORDER BY tested_at DESC, wallpaper_id`
  const results: CompatibilityResult[] = []
  for (const raw of rows) {
    const decoded = decodeRow(raw)
    if (Option.isNone(decoded)) {
      yield* Effect.logWarning('Leaving out a compatibility row that does not decode:', raw)
      continue
    }
    const row = decoded.value
    results.push({
      wallpaperId: row.wallpaper_id,
      status: row.status,
      source: row.source,
      errors: [...row.errors],
      testedAt: row.tested_at,
    })
  }
  return results
})

/**
 * The id of the saved wallpaper at `wallpaperPath`: the one a scan saved there,
 * or the one its Steam folder names, which may have no files yet. Null when the
 * library has no row for it.
 */
const savedIdAt = (wallpaperPath: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ id: string }>`SELECT id FROM wallpapers
      WHERE path = ${wallpaperPath} OR id = ${steamWallpaperKey(wallpaperPath)}
      ORDER BY path IS ${wallpaperPath} DESC LIMIT 1`
    return rows[0]?.id ?? null
  })

/**
 * Whether a run of the wallpaper at `wallpaperPath` is worth recording: it has
 * no result yet, from a scan or the user, and the app can key it.
 */
export const isUntestedAt = (wallpaperPath: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const id = (yield* savedIdAt(wallpaperPath)) ?? steamWallpaperKey(wallpaperPath)
    if (id === null) return false
    const rows = yield* sql`SELECT 1 FROM compatibility WHERE wallpaper_id = ${id}`
    return rows.length === 0
  })

/**
 * Saves what a run of the wallpaper at `wallpaperPath` showed. It replaces no
 * mark the user set, and replaces an earlier scan only with a worse status, so
 * a backend that fails after a clean start still counts as failing. Saves
 * nothing for a wallpaper the library has no row for yet, such as a Workshop
 * download whose apply has not been recorded; a later chunk of output saves it.
 * Resolves to whether the result changed.
 */
export const recordScan = (
  wallpaperPath: string,
  status: CompatibilityStatus,
  errors: readonly string[],
  at: number,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const record = Effect.gen(function* () {
      const id = yield* savedIdAt(wallpaperPath)
      if (id === null) return false
      const [before] = yield* sql<{
        status: CompatibilityStatus
        source: string
      }>`SELECT status, source FROM compatibility WHERE wallpaper_id = ${id}`
      const worse =
        before === undefined ||
        (before.source === 'scan' &&
          COMPATIBILITY_CONFIG[status].severity >
            (COMPATIBILITY_CONFIG[before.status]?.severity ?? 0))
      if (!worse) return false
      yield* upsert(id, status, 'scan', errors, at)
      return true
    })
    return yield* sql.withTransaction(record)
  })

/** Saves the user's mark on wallpaper `wallpaperId`, replacing what a scan saw. */
export const markCompatibility = (
  wallpaperId: WallpaperKey,
  status: CompatibilityStatus,
  at: number,
) => upsert(wallpaperId, status, 'manual', [], at)

const upsert = (
  wallpaperId: string,
  status: CompatibilityStatus,
  source: CompatibilityResult['source'],
  errors: readonly string[],
  at: number,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const row = {
      wallpaper_id: wallpaperId,
      status,
      source,
      errors: JSON.stringify(errors),
      tested_at: Math.round(at),
    }
    yield* sql`INSERT INTO compatibility ${sql.insert(row)}
      ON CONFLICT (wallpaper_id) DO UPDATE SET status = excluded.status,
        source = excluded.source, errors = excluded.errors, tested_at = excluded.tested_at`
  })
