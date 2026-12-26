import { Effect, Stream, type Context, type Layer } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { vi } from 'vite-plus/test'
import type { InvalidationKey } from '@wallpaperx/contracts/app'
import { RENDERER_BACKENDS } from '@wallpaperx/contracts/provider'
import type { AppRuntime, AppServices } from '../../src/main/runtime'
import { DatabaseService } from '../../src/main/services/database/database'
import { InvalidationService } from '../../src/main/services/invalidation'
import { SupervisorService } from '../../src/main/services/supervisor/supervisor'
import { withReleaseFolders } from '../../src/main/utils/host'
import type { TestEnv } from './test-env'

// The app's real main-process services on a test machine. Each `bootApp` builds a
// new runtime from fresh copies of every module and opens the database file again,
// as a new launch of the app would. Nothing is mocked: the renderer starts the fake
// backend, the supervisor saves to SQLite, the Steam provider reads the library on disk.

/** A row of the `wallpapers` table, as a scan of the library saves it. */
export interface LibraryRow {
  id: string
  path: string | null
  title?: string
  onDisk?: boolean
}

export interface TestApp {
  /** The runtime every service of this launch runs on, for code that takes one, such as `inProcessCaller`. */
  readonly runtime: AppRuntime
  /** Service `tag` of this launch, such as `app.service(SupervisorService)`. */
  service<I extends AppServices, S>(tag: Context.Key<I, S>): S
  /** Runs `effect` on this launch's services. */
  run<A, E>(effect: Effect.Effect<A, E, AppServices>): Promise<A>
  /** Runs raw SQL on the app's database. */
  sql<A extends object = Record<string, unknown>>(
    statement: string,
    params?: unknown[],
  ): Promise<readonly A[]>
  /** Saves `rows` as the library's wallpapers, as a scan would. */
  seedLibrary(rows: readonly LibraryRow[]): Promise<void>
  /** Quits as the app does: the supervisor stops every backend and keeps the saved screens. */
  quit(): Promise<void>
}

export interface BootOptions {
  /**
   * What the services run with in place of the app's own, such as
   * `TestClock.layer()` for a clock the test moves (`app.run(TestClock.adjust(...))`),
   * or `ConfigProvider.layer(...)` for environment variables the machine does not set.
   */
  layer?: Layer.Layer<never>
}

/**
 * Builds a runtime from fresh app modules and opens the database at `env.dbPath`,
 * migrating it and importing the old JSON files from `env.userData`, as main does at launch,
 * with the folders of downloaded backends first on PATH.
 */
export const bootApp = async (env: TestEnv, options: BootOptions = {}): Promise<TestApp> => {
  vi.resetModules()
  // As main does: the backends the app downloads run ahead of the rest of PATH
  process.env.PATH = withReleaseFolders(
    process.env.PATH,
    env.userData,
    Object.values(RENDERER_BACKENDS),
  )
  const { makeAppRuntime } = await import('../../src/main/runtime')
  const runtime = makeAppRuntime(options.layer)
  // Tags are found by their key, so the ones a test imports find this runtime's services
  const service = <I extends AppServices, S>(tag: Context.Key<I, S>): S =>
    runtime.runSync(Effect.service(tag))
  const database = service(DatabaseService)
  await runtime.runPromise(database.open({ filename: env.dbPath, oldFilesFolder: env.userData }))

  const sql = <A extends object = Record<string, unknown>>(
    statement: string,
    params: unknown[] = [],
  ) =>
    runtime.runPromise(
      database.run(
        Effect.gen(function* () {
          const client = yield* SqlClient.SqlClient
          return yield* client.unsafe<A>(statement, params)
        }),
      ),
    )

  return {
    runtime,
    service,
    run: (effect) => runtime.runPromise(effect),
    sql,
    async seedLibrary(rows) {
      for (const row of rows) {
        await sql(
          `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
           VALUES (?, 'steam', ?, 'wallpaper-engine', ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET path = excluded.path, on_disk = excluded.on_disk,
             title = excluded.title`,
          [
            row.id,
            row.id.slice(row.id.indexOf(':') + 1),
            row.title ?? null,
            row.path,
            row.onDisk === false ? 0 : 1,
          ],
        )
      }
    },
    async quit() {
      service(SupervisorService).shutdown()
      await runtime.runPromise(database.close)
      await runtime.dispose()
    },
  }
}

/**
 * Calls `onKey` with each key `runtime`'s services announce from now on, until the
 * returned function is called or the runtime is disposed. It subscribes before it
 * returns, and a key reaches `onKey` as it is emitted.
 */
export const onInvalidate = (
  runtime: AppRuntime,
  onKey: (key: InvalidationKey) => void,
): (() => void) => {
  const listening = runtime.runFork(
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      yield* Stream.runForEach(invalidation.subscribe, (key) => Effect.sync(() => onKey(key)))
    }),
  )
  return () => listening.interruptUnsafe()
}
