import type { Effect, Exit } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'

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
  /**
   * The folder the app's migrations and imports read the old JSON files from.
   * Defaults to the database file's folder.
   */
  oldFilesFolder?: string
  /**
   * The Steam libraries the app's imports read Steam's `config.json` from. When
   * given, the app's imports run; null, as when finding the libraries failed,
   * leaves the playlist import owed. Left out, no imports run unless `imports` is given.
   */
  steamLibraries?: readonly string[] | null
  /** Defaults to the app's migrations, importing the old JSON files from `oldFilesFolder`. */
  migrations?: Migrations
  /** Imports of other programs' files; the app's when `steamLibraries` is given, none otherwise. */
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

  /** Runs a query program as `run` does, and resolves with how it ended instead of rejecting. */
  runExit<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<Exit.Exit<A, E | Error>>

  /** Closes the file. Waits for running queries. */
  close(): Promise<void>
}
