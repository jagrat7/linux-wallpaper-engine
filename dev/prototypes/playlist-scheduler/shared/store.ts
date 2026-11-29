import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { emit } from './io'
import {
  delayMs,
  stepPosition,
  type Intent,
  type Phase,
  type Session,
  type Stale,
} from './playlist'

/**
 * The scheduler's SQL, shared by every candidate. Every write that moves a
 * session bumps `revision`, and every write made on behalf of scheduled work
 * checks the revision it was scheduled under first (compare and set).
 */

interface SessionRow {
  screen: string
  playlist_id: string
  revision: number
  sequence: string
  position: number
  phase: string
  due_at: number | null
  remaining_ms: number | null
  delay: number
}

const toSession = (row: SessionRow): Session => ({
  screen: row.screen,
  playlistId: row.playlist_id,
  revision: row.revision,
  sequence: JSON.parse(row.sequence) as string[],
  position: row.position,
  phase: row.phase as Phase,
  dueAt: row.due_at,
  remainingMs: row.remaining_ms,
  delayMs: delayMs(row.delay),
})

const selectSessions = (screen?: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<SessionRow>`
      SELECT s.*, p.delay FROM playlist_sessions s JOIN playlists p ON p.id = s.playlist_id
      WHERE ${screen === undefined ? sql`1 = 1` : sql`s.screen = ${screen}`}
      ORDER BY s.screen
    `
    return rows.map(toSession)
  })

export const loadSessions = selectSessions()
export const loadSession = (screen: string) =>
  Effect.map(selectSessions(screen), (sessions) => sessions[0])

export type Move =
  /** Start a playlist on the screen, or change to another. A user action always wins. */
  | { kind: 'start'; playlistId: string }
  /**
   * Move along the sequence. Scheduled work passes the revision it was scheduled
   * under and is refused when the row has moved on. A user's next or previous passes none.
   */
  | { kind: 'step'; by: 1 | -1; expectedRevision?: number }

/** Choose the next item and save it as `applying` before anything is shown. */
export const beginSwitch = (screen: string, move: Move, now = Date.now()) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const current = yield* loadSession(screen)
    let playlistId: string
    let sequence: string[]
    let position: number
    if (move.kind === 'start') {
      playlistId = move.playlistId
      const items = yield* sql<{ wallpaper_id: string }>`
        SELECT wallpaper_id FROM playlist_items WHERE playlist_id = ${playlistId} ORDER BY position
      `
      sequence = items.map((item) => item.wallpaper_id)
      position = 0
    } else {
      if (!current) return { stale: true, current: null } satisfies Stale
      if (move.expectedRevision !== undefined && current.revision !== move.expectedRevision)
        return { stale: true, current: current.revision } satisfies Stale
      playlistId = current.playlistId
      sequence = current.sequence
      position = stepPosition(current.position, move.by, sequence.length)
    }
    const revision = (current?.revision ?? 0) + 1
    yield* sql`
      INSERT INTO playlist_sessions
        (screen, playlist_id, revision, sequence, position, phase, due_at, remaining_ms, updated_at)
      VALUES (${screen}, ${playlistId}, ${revision}, ${JSON.stringify(sequence)}, ${position}, 'applying', NULL, NULL, ${now})
      ON CONFLICT (screen) DO UPDATE SET
        playlist_id = excluded.playlist_id, revision = excluded.revision, sequence = excluded.sequence,
        position = excluded.position, phase = 'applying', due_at = NULL, remaining_ms = NULL,
        updated_at = excluded.updated_at
    `
    return { screen, playlistId, revision, wallpaperId: sequence[position]! } satisfies Intent
  }).pipe(
    (program) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(program)),
    Effect.tap((result) =>
      Effect.sync(() =>
        'stale' in result
          ? emit('stale', { screen, at: 'begin', move, current: result.current })
          : emit('intent', { ...result, move: move.kind === 'start' ? 'start' : `step${move.by}` }),
      ),
    ),
  )

/** The renderer showed the intent: start waiting and record what the screen shows. */
export const finishSwitch = (intent: Intent, now = Date.now()) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const current = yield* loadSession(intent.screen)
    if (!current || current.revision !== intent.revision || current.phase !== 'applying')
      return { stale: true, current: current?.revision ?? null } satisfies Stale
    const dueAt = now + current.delayMs
    yield* sql`
      UPDATE playlist_sessions SET phase = 'waiting', due_at = ${dueAt}, updated_at = ${now}
      WHERE screen = ${intent.screen} AND revision = ${intent.revision}
    `
    yield* upsertScreenState(intent.screen, intent.wallpaperId, intent.playlistId, false, now)
    return { dueAt }
  }).pipe(
    (program) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(program)),
    Effect.tap((result) =>
      Effect.sync(() =>
        'stale' in result
          ? emit('stale', {
              screen: intent.screen,
              at: 'finish',
              revision: intent.revision,
              current: result.current,
            })
          : emit('applied', { ...intent, dueAt: result.dueAt }),
      ),
    ),
  )

const upsertScreenState = (
  screen: string,
  wallpaperId: string,
  playlistId: string,
  paused: boolean,
  now: number,
) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`
      INSERT INTO screen_state (screen, wallpaper_id, playlist_id, paused, updated_at)
      VALUES (${screen}, ${wallpaperId}, ${playlistId}, ${paused ? 1 : 0}, ${now})
      ON CONFLICT (screen) DO UPDATE SET
        wallpaper_id = excluded.wallpaper_id, playlist_id = excluded.playlist_id,
        paused = excluded.paused, updated_at = excluded.updated_at
    `,
  )

export type Toggle =
  | { revision: number; dueAt: number; remainingMs: number }
  | { busy: Phase | null }

/** Pause a waiting session, keeping the time it had left. Refused while applying. */
export const pauseSession = (screen: string, now = Date.now()) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const current = yield* loadSession(screen)
    if (!current || current.phase !== 'waiting')
      return { busy: current?.phase ?? null } satisfies Toggle
    const remainingMs = Math.max(0, (current.dueAt ?? now) - now)
    const revision = current.revision + 1
    yield* sql`
      UPDATE playlist_sessions SET phase = 'paused', revision = ${revision}, due_at = NULL,
        remaining_ms = ${remainingMs}, updated_at = ${now}
      WHERE screen = ${screen}
    `
    yield* sql`UPDATE screen_state SET paused = 1, updated_at = ${now} WHERE screen = ${screen}`
    return { revision, dueAt: now + remainingMs, remainingMs } satisfies Toggle
  }).pipe(
    (program) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(program)),
    Effect.tap((result) => Effect.sync(() => emit('paused', { screen, ...result }))),
  )

/** Resume a paused session with the time it had left. */
export const resumeSession = (screen: string, now = Date.now()) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const current = yield* loadSession(screen)
    if (!current || current.phase !== 'paused')
      return { busy: current?.phase ?? null } satisfies Toggle
    const remainingMs = current.remainingMs ?? 0
    const dueAt = now + remainingMs
    const revision = current.revision + 1
    yield* sql`
      UPDATE playlist_sessions SET phase = 'waiting', revision = ${revision}, due_at = ${dueAt},
        remaining_ms = NULL, updated_at = ${now}
      WHERE screen = ${screen}
    `
    yield* sql`UPDATE screen_state SET paused = 0, updated_at = ${now} WHERE screen = ${screen}`
    return { revision, dueAt, remainingMs } satisfies Toggle
  }).pipe(
    (program) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(program)),
    Effect.tap((result) => Effect.sync(() => emit('resumed', { screen, ...result }))),
  )

/** End rotation on the screen. Any work still scheduled for it becomes stale. */
export const stopSession = (screen: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM playlist_sessions WHERE screen = ${screen}`
    yield* sql`DELETE FROM screen_state WHERE screen = ${screen}`
  }).pipe(Effect.tap(() => Effect.sync(() => emit('stopped', { screen }))))

/** The item at the session's position, for restoring a screen after a restart. */
export const currentIntent = (session: Session): Intent => ({
  screen: session.screen,
  playlistId: session.playlistId,
  revision: session.revision,
  wallpaperId: session.sequence[session.position]!,
})
