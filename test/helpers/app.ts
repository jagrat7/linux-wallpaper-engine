import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { vi } from 'vite-plus/test'
import type { Imports } from '../../src/main/services/database/database'
import type { TestEnv } from './test-env'

// The app's real main-process services on a test machine. Services are module
// singletons, so each `bootApp` loads fresh copies of every module and opens the
// database file again, as a new launch of the app would. Nothing is mocked: the
// renderer starts the fake backend, the supervisor saves to SQLite, the Steam
// provider reads the library on disk.

const modules = {
  database: () => import('../../src/main/services/database/database'),
  supervisor: () => import('../../src/main/services/supervisor/supervisor'),
  renderer: () => import('../../src/main/services/renderers/renderer'),
  playlists: () => import('../../src/main/services/playlists/playlist'),
  providers: () => import('../../src/main/services/providers/provider'),
  compatibility: () => import('../../src/main/services/compatibility'),
  settings: () => import('../../src/main/services/settings'),
  invalidation: () => import('../../src/main/services/invalidation'),
  systemTheme: () => import('../../src/main/services/system-theme/system-theme'),
  display: () => import('../../src/main/services/display'),
}

type Modules = typeof modules
type Loaded<K extends keyof Modules> = Awaited<ReturnType<Modules[K]>>

/** A row of the `wallpapers` table, as a scan of the library saves it. */
export interface LibraryRow {
  id: string
  path: string | null
  title?: string
  onDisk?: boolean
}

export interface TestApp {
  load<K extends keyof Modules>(name: K): Promise<Loaded<K>>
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

/**
 * Load fresh app modules and open the database at `env.dbPath`, migrating it and
 * importing the old JSON files from `env.userData`, as main does at launch.
 */
export const bootApp = async (env: TestEnv, imports: Imports = {}): Promise<TestApp> => {
  vi.resetModules()
  const loaded = new Map<keyof Modules, Promise<unknown>>()
  const load = <K extends keyof Modules>(name: K): Promise<Loaded<K>> => {
    if (!loaded.has(name)) loaded.set(name, modules[name]())
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return loaded.get(name) as Promise<Loaded<K>>
  }
  const { databaseService, appMigrations } = await load('database')
  await databaseService.open({
    filename: env.dbPath,
    migrations: appMigrations(env.userData),
    imports,
  })

  const sql = <A extends object = Record<string, unknown>>(
    statement: string,
    params: unknown[] = [],
  ) =>
    databaseService.run(
      Effect.gen(function* () {
        const client = yield* SqlClient.SqlClient
        return yield* client.unsafe<A>(statement, params)
      }),
    )

  return {
    load,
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
      if (loaded.has('supervisor')) (await load('supervisor')).supervisorService.shutdown()
      else if (loaded.has('renderer')) (await load('renderer')).wallpaperEngineRenderer.shutdown()
      await databaseService.close()
    },
  }
}
