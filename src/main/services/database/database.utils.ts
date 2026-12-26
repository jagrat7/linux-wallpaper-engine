import * as fs from 'node:fs'
import * as path from 'node:path'
import { Cause, Clock, type Context, Effect, Exit, Layer, Scope } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Migrator from 'effect/sql/Migrator'
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient'
import * as SqliteMigrator from '@effect/sql-sqlite-node/SqliteMigrator'
import { appImports, appMigrations } from './database.migrations'
import { toError } from '../../utils/effect'
import type { DatabaseOptions, Imports } from './database.types'

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26
const DAMAGED_SQLITE_CODES = new Set([SQLITE_CORRUPT, SQLITE_NOTADB])
const primarySqliteCode = (extendedCode: number) => extendedCode & 0xff

/** The highest id among migration keys such as `0002_overrides`, or 0 when there are none. */
export function latestMigrationId(keys: readonly string[]): number {
  let latest = 0
  for (const key of keys) {
    const id = Number(/^(\d+)_/.exec(key)?.[1] ?? 0)
    if (id > latest) latest = id
  }
  return latest
}

/** Where the copy of `filename` taken before migrating to `version` goes. */
export const backupPath = (filename: string, version: number): string =>
  `${filename}.before-${String(version).padStart(4, '0')}.bak`

/** Whether an error, or any error it was caused by, says the file is damaged or is not SQLite. */
export function isDamagedDatabase(error: unknown): boolean {
  const seen = new Set<unknown>()
  const queue: unknown[] = [error]
  while (queue.length > 0) {
    const current = queue.shift()
    if (typeof current !== 'object' || current === null || seen.has(current)) continue
    seen.add(current)
    const { errcode, cause, reason } = current as {
      errcode?: unknown
      cause?: unknown
      reason?: unknown
    }
    if (typeof errcode === 'number' && DAMAGED_SQLITE_CODES.has(primarySqliteCode(errcode)))
      return true
    queue.push(cause, reason)
  }
  return false
}

const WAL_SIZE_LIMIT_BYTES = 128 * 1024 * 1024
const MIGRATIONS_TABLE = 'effect_sql_migrations'
// The imports that are done, by name; the database's own record, like the migrations table
const IMPORTS_TABLE = 'completed_imports'

const appliedMigrationId = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const tables =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${MIGRATIONS_TABLE}`
  if (tables.length === 0) return 0
  const rows = yield* sql<{
    id: number | null
  }>`SELECT max(migration_id) AS id FROM ${sql(MIGRATIONS_TABLE)}`
  return rows[0]?.id ?? 0
})

const backUpBeforeMigrating = (filename: string, latest: number) =>
  Effect.gen(function* () {
    if (filename === ':memory:') return
    const applied = yield* appliedMigrationId
    if (applied === 0 || applied >= latest) return
    const destination = backupPath(filename, latest)
    yield* Effect.sync(() => fs.rmSync(destination, { force: true }))
    yield* (yield* SqliteClient.SqliteClient).backup(destination)
  })

/** Runs each of `imports` not yet done, recording it as done in the same transaction. Never fails. */
const runOwedImports = (imports: Imports) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`CREATE TABLE IF NOT EXISTS ${sql(IMPORTS_TABLE)} (
      name TEXT PRIMARY KEY,
      completed_at INTEGER NOT NULL
    ) STRICT`
    const done = new Set(
      (yield* sql<{ name: string }>`SELECT name FROM ${sql(IMPORTS_TABLE)}`).map((row) => row.name),
    )
    for (const [name, run] of Object.entries(imports)) {
      if (done.has(name)) continue
      const record = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        yield* sql`INSERT INTO ${sql(IMPORTS_TABLE)} ${sql.insert({ name, completed_at: now })}`
      })
      yield* sql.withTransaction(Effect.andThen(run, record)).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`Import ${name} failed; it runs again on the next launch`, cause),
        ),
        Effect.annotateLogs({ import: name }),
      )
    }
  })

/**
 * The database as an Effect layer: opens the file, turns on foreign keys, backs
 * the file up when migrations are pending, runs them, then runs the imports
 * not yet done. Provides `SqlClient`.
 */
export const layer = ({
  filename,
  oldFilesFolder = path.dirname(filename),
  steamLibraries,
  migrations = appMigrations(oldFilesFolder),
  imports = steamLibraries === undefined ? {} : appImports(steamLibraries, oldFilesFolder),
}: DatabaseOptions) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`PRAGMA foreign_keys = ON`
      yield* sql.unsafe(`PRAGMA journal_size_limit = ${WAL_SIZE_LIMIT_BYTES}`)
      yield* backUpBeforeMigrating(filename, latestMigrationId(Object.keys(migrations)))
      yield* SqliteMigrator.run({
        loader: Migrator.fromRecord(migrations),
        table: MIGRATIONS_TABLE,
      })
      yield* runOwedImports(imports)
    }),
  ).pipe(Layer.provideMerge(SqliteClient.layer({ filename })))

/**
 * Opens the database and brings its schema up to date, in a scope of its own
 * under the current one: closing either closes the file. Gives back what a
 * query program runs with. Fails with a message the user can act on when the
 * file is damaged; a failed open leaves nothing open.
 */
export const openDatabase = (
  options: DatabaseOptions,
): Effect.Effect<Context.Context<SqlClient.SqlClient>, Error, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope, 'sequential')
    return yield* Layer.buildWithScope(layer(options), scope).pipe(
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    )
  }).pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
      const error = Cause.squash(cause)
      if (!isDamagedDatabase(error)) return Effect.fail(toError(error))
      return Effect.fail(
        new Error(
          `The database at ${options.filename} is damaged or is not a SQLite database. ` +
            'Quit the app, move that file and any -wal and -shm files next to it out of the folder, ' +
            'then start the app again to create a new one.',
          { cause: error },
        ),
      )
    }),
  )
