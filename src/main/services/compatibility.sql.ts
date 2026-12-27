import { Effect, Option, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  COMPATIBILITY_CONFIG,
  COMPATIBILITY_SOURCES,
  COMPATIBILITY_STATUSES,
  type CompatibilityResult,
  type CompatibilityStatus,
} from '@wallpaperx/contracts/compatibility'
import { PROVIDER_IDS, type WallpaperKey } from '@wallpaperx/contracts/provider'

// ── The compatibility service's table ──────────────────────────────────────
// What each wallpaper's runs showed, or the user marked, lives in `compatibility`
// (docs/adr/0005-sqlite-through-effect-sql.md). Rows become `CompatibilityResult`
// here and never leave this file. `wallpapers` belongs to the wallpaper service:
// this file only reads it, to check a wallpaper has a row to record against.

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
 * Whether a run of wallpaper `wallpaperId` is worth recording: it has no result
 * yet, from a scan or the user.
 */
export const isUntested = (wallpaperId: WallpaperKey) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql`SELECT 1 FROM compatibility WHERE wallpaper_id = ${wallpaperId}`
    return rows.length === 0
  })

/**
 * Saves what a run of wallpaper `wallpaperId` showed. It replaces no
 * mark the user set, and replaces an earlier scan only with a worse status, so
 * a host program that fails after a clean start still counts as failing. Saves
 * nothing for a wallpaper the library has no row for; applying gives a Steam
 * folder no scan has saved its row before the host program starts. Resolves to
 * whether the result changed.
 */
export const recordScan = (
  wallpaperId: WallpaperKey,
  status: CompatibilityStatus,
  errors: readonly string[],
  at: number,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const record = Effect.gen(function* () {
      const saved = yield* sql`SELECT 1 FROM wallpapers WHERE id = ${wallpaperId}`
      if (saved.length === 0) return false
      const [before] = yield* sql<{
        status: CompatibilityStatus
        source: string
      }>`SELECT status, source FROM compatibility WHERE wallpaper_id = ${wallpaperId}`
      const worse =
        before === undefined ||
        (before.source === 'scan' &&
          COMPATIBILITY_CONFIG[status].severity >
            (COMPATIBILITY_CONFIG[before.status]?.severity ?? 0))
      if (!worse) return false
      yield* upsert(wallpaperId, status, 'scan', errors, at)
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
