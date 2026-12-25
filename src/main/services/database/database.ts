import { Context, Effect, Layer } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { fromPromise, toError } from '../../utils/effect'
import type { Database, DatabaseOptions } from './database.types'
import { openDatabase } from './database.utils'

/**
 * The app's database, which services run their queries on. Main opens it once
 * at launch; a query sent before that waits for it. When opening fails, every
 * query fails with the reason, so a service can fall back to what it read before.
 * Owns the file only: each service owns its tables and writes its own SQL.
 */
export class DatabaseService extends Context.Service<
  DatabaseService,
  {
    /** Opens and migrates the file, then serves every query. Opening again after `close` serves the new file. */
    open(options: DatabaseOptions): Effect.Effect<void, Error>

    /**
     * Runs a query program. Queries run one at a time, in order. Wrap writes that
     * belong together in `sql.withTransaction`: when the program fails, none of them stay.
     * Fails with the program's error, with why the database could not be opened, and once it is closed.
     */
    run<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Effect.Effect<A, E | Error>

    /** Closes the file. Waits for running queries. */
    readonly close: Effect.Effect<void>
  }
>()('wallpaperx/DatabaseService') {
  static readonly layer = Layer.effect(
    DatabaseService,
    Effect.sync(() => {
      let settleFirstOpen!: (opening: Promise<Database>) => void
      let opened = new Promise<Database>((resolve) => {
        settleFirstOpen = resolve
      })
      // Queries sent before the first open see it fail; with none, it is not unhandled
      opened.catch(() => {})
      let openCalled = false

      const database = Effect.tryPromise({ try: () => opened, catch: toError })

      return DatabaseService.of({
        open: (options) =>
          fromPromise(() => {
            const opening = openDatabase(options)
            // Queries see a failed open; this keeps it from also counting as unhandled
            opening.catch(() => {})
            settleFirstOpen(opening)
            opened = opening
            openCalled = true
            return opening.then(() => undefined)
          }),

        run: (program) =>
          Effect.flatMap(database, (handle) =>
            Effect.flatMap(
              Effect.promise(() => handle.runExit(program)),
              (exit) => exit,
            ),
          ),

        close: Effect.promise(async () => {
          if (!openCalled) return
          const handle = await opened.catch(() => null)
          await handle?.close()
        }),
      })
    }),
  )
}
