import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { openDatabase, type Database } from './database'
import { MIGRATIONS } from './database.migrations'

const exec = <A extends object = Record<string, unknown>>(statement: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return yield* sql.unsafe<A>(statement)
  })

const insertWallpaper = (id: string) =>
  exec(
    `INSERT INTO wallpapers (id, provider, provider_item_id, kind) VALUES ('${id}', 'steam', '${id.split(':')[1]}', 'wallpaper-engine')`,
  )

const insertPlaylist = (id: string) =>
  exec(
    `INSERT INTO playlists (id, name, delay, time_unit, mode, play_order, updated_at) VALUES ('${id}', '${id}', 1, 'minutes', 'timer', 'sequential', 0)`,
  )

describe('MIGRATIONS', () => {
  let db: Database

  beforeEach(async () => {
    db = await openDatabase({ filename: ':memory:', migrations: MIGRATIONS })
  })

  afterEach(() => db.close())

  it('creates every table', async () => {
    const tables = await db.run(
      exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'effect_%' ORDER BY name`,
      ),
    )

    expect(tables.map((row) => row.name)).toEqual([
      'compatibility',
      'playlist_items',
      'playlists',
      'screen_state',
      'wallpaper_overrides',
      'wallpapers',
    ])
  })

  it('allows one wallpaper per provider item', async () => {
    await db.run(insertWallpaper('steam:1'))

    await expect(
      db.run(
        exec(
          `INSERT INTO wallpapers (id, provider, provider_item_id, kind) VALUES ('steam:other', 'steam', '1', 'wallpaper-engine')`,
        ),
      ),
    ).rejects.toThrow()
  })

  it('keeps a wallpaper that is not on disk until something deletes it', async () => {
    await db.run(insertWallpaper('steam:1'))

    const [row] = await db.run(exec(`SELECT on_disk, tags FROM wallpapers WHERE id = 'steam:1'`))
    expect(row).toEqual({ on_disk: 0, tags: '[]' })
  })

  it('removes overrides and compatibility with their wallpaper', async () => {
    await db.run(insertWallpaper('steam:1'))
    await db.run(exec(`INSERT INTO wallpaper_overrides VALUES ('steam:1', '{"volume":40}', 0)`))
    await db.run(exec(`INSERT INTO compatibility VALUES ('steam:1', 'minor', 'scan', '[]', 0)`))

    await db.run(exec(`DELETE FROM wallpapers WHERE id = 'steam:1'`))

    expect(await db.run(exec('SELECT * FROM wallpaper_overrides'))).toEqual([])
    expect(await db.run(exec('SELECT * FROM compatibility'))).toEqual([])
  })

  it('refuses a playlist item or screen for a wallpaper it does not know', async () => {
    await db.run(insertPlaylist('morning'))

    await expect(
      db.run(exec(`INSERT INTO playlist_items VALUES ('morning', 0, 'steam:missing')`)),
    ).rejects.toThrow()
    await expect(
      db.run(
        exec(
          `INSERT INTO screen_state (screen, wallpaper_id, updated_at) VALUES ('DP-1', 'steam:missing', 0)`,
        ),
      ),
    ).rejects.toThrow()
  })

  it('keeps a screen on its wallpaper when its playlist is deleted', async () => {
    await db.run(insertWallpaper('steam:1'))
    await db.run(insertPlaylist('morning'))
    await db.run(exec(`INSERT INTO playlist_items VALUES ('morning', 0, 'steam:1')`))
    await db.run(
      exec(
        `INSERT INTO screen_state (screen, wallpaper_id, playlist_id, updated_at) VALUES ('DP-1', 'steam:1', 'morning', 0)`,
      ),
    )

    await db.run(exec(`DELETE FROM playlists WHERE id = 'morning'`))

    expect(await db.run(exec('SELECT * FROM playlist_items'))).toEqual([])
    expect(
      await db.run(exec('SELECT screen, wallpaper_id, playlist_id FROM screen_state')),
    ).toEqual([{ screen: 'DP-1', wallpaper_id: 'steam:1', playlist_id: null }])
  })
})
