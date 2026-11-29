import * as fs from 'node:fs'
import * as path from 'node:path'
import { Clock, Effect, Layer, ManagedRuntime } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Migrator from 'effect/sql/Migrator'
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient'
import * as SqliteMigrator from '@effect/sql-sqlite-node/SqliteMigrator'
import { appMigrations } from './database.migrations'

export { appImports, appMigrations } from './database.migrations'
import { backupPath, isDamagedDatabase, latestMigrationId } from './database.utils'

/**
 * Schema changes keyed `<id>_<name>`, such as `0001_wallpapers`. They run in id
 * order, each once, and a released one never changes: a fix is a new migration.
 */
export type Migrations = Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>>

/**
 * Imports of files another program owns, by name, such as the playlists in
 * Steam's `config.json`. After the migrations, each one not yet done runs, in
 * the order given, in a transaction of its own and is recorded as done with it. One that fails is
 * logged and runs again on the next launch; it never keeps the database closed.
 */
export type Imports = Record<string, Effect.Effect<void, unknown, SqlClient.SqlClient>>

export interface DatabaseOptions {
  /** The database file, or `:memory:` in tests. */
  filename: string
  /** Defaults to the app's migrations, importing the old JSON files from the database file's folder. */
  migrations?: Migrations
  /** Imports of other programs' files; none by default. */
  imports?: Imports
}

/**
 * The app's SQLite database, for code that is not written in Effect.
 * Services own their tables and write their own SQL; this only runs it.
 * See docs/adr/0005-sqlite-through-effect-sql.md.
 */
export interface Database {
  /**
   * Runs a query program. Queries run one at a time, in order. Wrap writes that
   * belong together in `sql.withTransaction`: when the program fails, none of them stay.
   * Rejects with the program's error, and once the database is closed.
   */
  run<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A>

  /** Closes the file. Waits for running queries. */
  close(): Promise<void>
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
  migrations = appMigrations(path.dirname(filename)),
  imports = {},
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
 * Opens the database and brings its schema up to date before resolving.
 * Rejects with a message the user can act on when the file is damaged.
 */
export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  const runtime = ManagedRuntime.make(layer(options))
  try {
    await runtime.runPromise(Effect.void)
  } catch (error) {
    await runtime.dispose()
    if (!isDamagedDatabase(error)) throw error
    throw new Error(
      `The database at ${options.filename} is damaged or is not a SQLite database. ` +
        'Quit the app, move that file and any -wal and -shm files next to it out of the folder, ' +
        'then start the app again to create a new one.',
      { cause: error },
    )
  }
  return {
    run: (program) => runtime.runPromise(program),
    close: () => runtime.dispose(),
  }
}

/**
 * The app's database, which services run their queries on. Main opens it once
 * at launch; a query sent before that waits for it. When opening fails, every
 * query rejects with the reason, so a service can fall back to what it read before.
 * Owns the file only: each service owns its tables and writes its own SQL.
 */
class DatabaseService implements Database {
  private static instance: DatabaseService | null = null

  private opened: Promise<Database>
  private settleFirstOpen!: (opening: Promise<Database>) => void
  private openCalled = false

  private constructor() {
    this.opened = new Promise((resolve) => {
      this.settleFirstOpen = resolve
    })
    // Queries sent before the first open see it fail; with none, it is not unhandled
    this.opened.catch(() => {})
  }

  static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService()
    }
    return DatabaseService.instance
  }

  /** Opens and migrates the file, then serves every query. Opening again after `close` serves the new file. */
  open(options: DatabaseOptions): Promise<void> {
    const opening = openDatabase(options)
    // Queries see a failed open; this keeps it from also counting as unhandled
    opening.catch(() => {})
    this.settleFirstOpen(opening)
    this.opened = opening
    this.openCalled = true
    return opening.then(() => undefined)
  }

  async run<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> {
    return (await this.opened).run(program)
  }

  async close(): Promise<void> {
    if (!this.openCalled) return
    const database = await this.opened.catch(() => null)
    await database?.close()
  }
}

export const databaseService = DatabaseService.getInstance()
