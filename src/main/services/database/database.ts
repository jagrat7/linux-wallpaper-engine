import { Context, Deferred, Effect, Layer, Scope } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { DatabaseOptions } from './database.types'
import { openDatabase } from './database.utils'

/**
 * The app's database, which services run their queries on. Main opens it once
 * at launch; a query sent before that waits for it. When opening fails, every
 * query fails with the reason, so a service can fall back to what it read before.
 * The file closes with the layer, after the services that query it.
 * Owns the file only: each service owns its tables and writes its own SQL.
 */
export class DatabaseService extends Context.Service<
  DatabaseService,
  {
    /** Opens and migrates the file, then serves every query. Opening again serves the new file. */
    open(options: DatabaseOptions): Effect.Effect<void, Error>

    /**
     * Runs a query program. Queries run one at a time, in order. Wrap writes that
     * belong together in `sql.withTransaction`: when the program fails, none of them stay.
     * Fails with the program's error, and with why the database could not be opened.
     */
    run<A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Effect.Effect<A, E | Error>
  }
>()('wallpaperx/DatabaseService') {
  static readonly layer = Layer.effect(
    DatabaseService,
    Effect.gen(function* () {
      // Each open's file stays open in this scope until the layer is released
      const scope = yield* Effect.scope
      const firstOpen = yield* Deferred.make<Context.Context<SqlClient.SqlClient>, Error>()
      let opened = Deferred.await(firstOpen)

      return DatabaseService.of({
        open: (options) =>
          Effect.gen(function* () {
            const opening = yield* Deferred.make<Context.Context<SqlClient.SqlClient>, Error>()
            // Queries sent from now on wait for this open
            opened = Deferred.await(opening)
            // Settled however the open ends, interrupted too, so no query waits forever
            yield* openDatabase(options).pipe(
              Scope.provide(scope),
              Effect.onExit((exit) =>
                Effect.andThen(Deferred.done(opening, exit), Deferred.done(firstOpen, exit)),
              ),
            )
          }),

        run: (program) =>
          Effect.suspend(() => opened).pipe(
            Effect.flatMap((context) => Effect.provideContext(program, context)),
          ),
      })
    }),
  )
}
