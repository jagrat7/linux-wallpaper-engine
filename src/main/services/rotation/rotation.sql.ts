import { Effect, Option, Schema } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { PROVIDER_IDS, type WallpaperKey } from '../../../shared/contracts/provider'
import type { RotationState } from './rotation.types'

// ── The rotation service's table ───────────────────────────────────────────
// Each rotating screen has one row in `playlist_rotations`
// (docs/adr/0006-playlist-rotation-on-effect-fibers.md). Rows become
// `RotationState` here and never leave this file. `wallpapers` belongs to the
// wallpaper service: this file only reads it, to find where an item is.

const WallpaperKeyColumn = Schema.TemplateLiteral([
  Schema.Literals(PROVIDER_IDS),
  ':',
  Schema.String,
])

const RotationRow = Schema.Struct({
  screen: Schema.String,
  playlist_id: Schema.String,
  revision: Schema.Number,
  sequence: Schema.fromJsonString(Schema.NonEmptyArray(WallpaperKeyColumn)),
  position: Schema.Number,
  phase: Schema.Literals(['applying', 'waiting', 'paused']),
  due_at: Schema.NullOr(Schema.Number),
  remaining_ms: Schema.NullOr(Schema.Number),
  failures: Schema.Number,
})
const decodeRow = Schema.decodeUnknownOption(RotationRow)

/** `row` as a rotation, or undefined when it does not decode or its position is out of its sequence. */
const toState = (raw: unknown): RotationState | undefined => {
  const row = Option.getOrUndefined(decodeRow(raw))
  if (!row || row.position < 0 || row.position >= row.sequence.length) return undefined
  return {
    screen: row.screen,
    playlistId: row.playlist_id,
    revision: row.revision,
    sequence: [...row.sequence],
    position: row.position,
    phase: row.phase,
    dueAt: row.due_at,
    remainingMs: row.remaining_ms,
    failures: row.failures,
  }
}

const COLUMNS =
  'screen, playlist_id, revision, sequence, position, phase, due_at, remaining_ms, failures'

/** Every saved rotation, by screen. Logs and leaves out a row that does not decode. */
export const savedRotations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql.unsafe(`SELECT ${COLUMNS} FROM playlist_rotations ORDER BY screen`)
  const rotations = new Map<string, RotationState>()
  for (const raw of rows) {
    const state = toState(raw)
    if (state) rotations.set(state.screen, state)
    else yield* Effect.logWarning('Leaving out a saved rotation that does not decode:', raw)
  }
  return rotations
})

/** What a change does to one screen's row. */
export type RotationChange = Omit<RotationState, 'screen' | 'revision'> | 'delete' | 'keep'

/**
 * Changes the rotation on `screen` in one transaction: reads its row, asks
 * `change` what to do with it, and writes the result with the revision raised
 * by one. With `expected`, the row must still have that revision, as for
 * scheduled work; otherwise nothing is written and it resolves to `stale`. A
 * row that does not decode counts as none. Resolves to the row as it now is.
 */
export const changeRotation = (
  screen: string,
  change: (current: RotationState | undefined) => RotationChange,
  at: number,
  expected?: number,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const write = Effect.gen(function* () {
      const [raw] = yield* sql.unsafe(
        `SELECT ${COLUMNS} FROM playlist_rotations WHERE screen = ?`,
        [screen],
      )
      const current = raw === undefined ? undefined : toState(raw)
      if (expected !== undefined && current?.revision !== expected) return 'stale' as const
      const next = change(current)
      if (next === 'keep') return current
      if (next === 'delete') {
        yield* sql`DELETE FROM playlist_rotations WHERE screen = ${screen}`
        return undefined
      }
      // A row that did not decode still holds a revision, which the new one passes
      const [saved] = yield* sql<{ revision: number }>`
        SELECT revision FROM playlist_rotations WHERE screen = ${screen}`
      const state: RotationState = { ...next, screen, revision: (saved?.revision ?? 0) + 1 }
      const row = {
        screen,
        playlist_id: state.playlistId,
        revision: state.revision,
        sequence: JSON.stringify(state.sequence),
        position: state.position,
        phase: state.phase,
        due_at: state.dueAt === null ? null : Math.round(state.dueAt),
        remaining_ms: state.remainingMs === null ? null : Math.round(state.remainingMs),
        failures: state.failures,
        updated_at: Math.round(at),
      }
      yield* sql`
        INSERT INTO playlist_rotations ${sql.insert(row)}
        ON CONFLICT (screen) DO UPDATE SET
          playlist_id = excluded.playlist_id, revision = excluded.revision,
          sequence = excluded.sequence, position = excluded.position, phase = excluded.phase,
          due_at = excluded.due_at, remaining_ms = excluded.remaining_ms,
          failures = excluded.failures, updated_at = excluded.updated_at`
      return state
    })
    return yield* sql.withTransaction(write)
  })

/** Deletes the rotations on `screens`, or every one when left out. Resolves to the screens that had one. */
export const deleteRotations = (screens?: readonly string[]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    if (screens?.length === 0) return []
    const rows = yield* screens
      ? sql<{
          screen: string
        }>`DELETE FROM playlist_rotations WHERE screen IN ${sql.in(screens)} RETURNING screen`
      : sql<{ screen: string }>`DELETE FROM playlist_rotations RETURNING screen`
    return rows.map((row) => row.screen)
  })

/**
 * Where wallpaper `id` is, as the library saved it last: its folder and kind.
 * Null when the library has no row for it, or no folder on disk.
 */
export const savedFolder = (id: WallpaperKey) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const [row] = yield* sql<{ kind: string; path: string | null; on_disk: number }>`
      SELECT kind, path, on_disk FROM wallpapers WHERE id = ${id}`
    if (!row || row.on_disk !== 1 || row.path === null) return null
    return { kind: row.kind, path: row.path }
  })
