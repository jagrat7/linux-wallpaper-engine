import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { openDatabase, type Database, type Migrations } from './database'
import { appImports, appMigrations } from './database.migrations'

const exec = <A extends object = Record<string, any>>(statement: string) =>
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
    db = await openDatabase({ filename: ':memory:', migrations: appMigrations('/nonexistent') })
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
      'completed_imports',
      'playlist_items',
      'playlist_rotations',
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

const schemaOnly = (folder: string): Migrations => ({
  '0001_initial_schema': appMigrations(folder)['0001_initial_schema'],
})

const wallpaperRows = (db: Database) =>
  db.run(
    exec(
      'SELECT id, provider, provider_item_id, kind, on_disk, title, last_applied_at FROM wallpapers ORDER BY id',
    ),
  )

const importRecords = (db: Database) =>
  db.run(exec(`SELECT name FROM effect_sql_migrations WHERE migration_id = 2`))

describe('0002_import_applied_history', () => {
  const fixture = path.join(__dirname, 'fixtures', 'active-wallpapers.json')
  let dir: string
  let filename: string
  let oldFile: string
  const opened: Database[] = []

  const open = async (migrations = appMigrations(dir)) => {
    const db = await openDatabase({ filename, migrations })
    opened.push(db)
    return db
  }
  const close = (db: Database) => {
    opened.splice(opened.indexOf(db), 1)
    return db.close()
  }
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-import-'))
    filename = path.join(dir, 'library.db')
    oldFile = path.join(dir, 'active-wallpapers.json')
    fs.copyFileSync(fixture, oldFile)
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const imported = [
    {
      id: 'steam:1309433451',
      provider: 'steam',
      provider_item_id: '1309433451',
      kind: 'wallpaper-engine',
      on_disk: 0,
      title: null,
      last_applied_at: 1764100000000,
    },
    {
      id: 'steam:2876034520',
      provider: 'steam',
      provider_item_id: '2876034520',
      kind: 'wallpaper-engine',
      on_disk: 0,
      title: null,
      last_applied_at: 1764200000000,
    },
    {
      id: 'steam:3785631484',
      provider: 'steam',
      provider_item_id: '3785631484',
      kind: 'wallpaper-engine',
      on_disk: 0,
      title: null,
      last_applied_at: 1764300000000,
    },
    {
      id: 'steam:octagonal',
      provider: 'steam',
      provider_item_id: 'octagonal',
      kind: 'wallpaper-engine',
      on_disk: 0,
      title: null,
      last_applied_at: 1763000000000,
    },
  ]

  it('keys each Steam folder by its id, keeps the latest time and skips the rest', async () => {
    const db = await open()

    expect(await wallpaperRows(db)).toEqual(imported)
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('WARN'),
      `Skipped 2 applied history entries in ${oldFile}`,
      expect.anything(),
    )
  })

  it('leaves the old file as it was', async () => {
    const before = fs.statSync(oldFile)

    await open()

    expect(fs.readFileSync(oldFile)).toEqual(fs.readFileSync(fixture))
    expect(fs.statSync(oldFile).mtimeMs).toBe(before.mtimeMs)
  })

  it('changes nothing when it runs again', async () => {
    const first = await open()
    await first.run(exec(`UPDATE wallpapers SET last_applied_at = 1 WHERE id = 'steam:octagonal'`))
    await first.run(exec('DELETE FROM effect_sql_migrations WHERE migration_id = 2'))
    await close(first)

    const second = await open()

    const rows = await wallpaperRows(second)
    expect(rows).toHaveLength(imported.length)
    expect(rows.find((row) => row.id === 'steam:octagonal')?.last_applied_at).toBe(1)
  })

  it('imports nothing when there is no old file', async () => {
    fs.rmSync(oldFile)

    const db = await open()

    expect(await wallpaperRows(db)).toEqual([])
    expect(await importRecords(db)).toEqual([{ name: 'import_applied_history' }])
  })

  it('leaves the database as it was when the old file is broken, and runs on the next launch', async () => {
    const before = await open(schemaOnly(dir))
    await before.run(insertWallpaper('steam:1'))
    await close(before)
    fs.writeFileSync(oldFile, '{"appliedHistory": {')

    await expect(open()).rejects.toThrow()

    const after = await open(schemaOnly(dir))
    expect((await wallpaperRows(after)).map((row) => row.id)).toEqual(['steam:1'])
    expect(await importRecords(after)).toEqual([])
    await close(after)

    fs.copyFileSync(fixture, oldFile)
    const fixed = await open()
    expect(await wallpaperRows(fixed)).toHaveLength(imported.length + 1)
  })
})

const overrideRows = (db: Database) =>
  db.run(exec('SELECT wallpaper_id, overrides FROM wallpaper_overrides ORDER BY wallpaper_id'))
const compatibilityRows = (db: Database) =>
  db.run(exec('SELECT * FROM compatibility ORDER BY wallpaper_id'))
const overridesImportRecord = (db: Database) =>
  db.run(exec(`SELECT name FROM effect_sql_migrations WHERE migration_id = 4`))

// The app's migrations before `id`, as a database a release before it left
const migrationsBefore = (folder: string, id: string): Migrations =>
  Object.fromEntries(Object.entries(appMigrations(folder)).filter(([name]) => name < id))

describe('0004_import_wallpaper_overrides', () => {
  const fixture = path.join(__dirname, 'fixtures', 'wallpaper-overrides.json')
  let dir: string
  let filename: string
  let oldFile: string
  const opened: Database[] = []

  const open = async (migrations = appMigrations(dir)) => {
    const db = await openDatabase({ filename, migrations })
    opened.push(db)
    return db
  }
  const close = (db: Database) => {
    opened.splice(opened.indexOf(db), 1)
    return db.close()
  }
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-import-'))
    filename = path.join(dir, 'library.db')
    oldFile = path.join(dir, 'wallpaper-overrides.json')
    fs.copyFileSync(fixture, oldFile)
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const importedOverrides = [
    {
      wallpaper_id: 'steam:1111111111',
      overrides: '{"disableMouse":true}',
    },
    {
      wallpaper_id: 'steam:1309433451',
      overrides:
        '{"audioProcessing":false,"scaling":"fit","customProperties":{"schemecolor":"0.1 0.2 0.3","showclock":"false"}}',
    },
    {
      // Two paths name it; the later entry wins
      wallpaper_id: 'steam:3785631484',
      overrides: '{"scaling":"stretch"}',
    },
  ]

  const importedCompatibility = [
    {
      wallpaper_id: 'steam:1111111111',
      status: 'unknown',
      source: 'manual',
      errors: '[]',
      tested_at: 1764400000001,
    },
    {
      wallpaper_id: 'steam:1309433451',
      status: 'broken',
      source: 'manual',
      errors: '[]',
      tested_at: 1764200000000,
    },
    {
      wallpaper_id: 'steam:2876034520',
      status: 'minor',
      source: 'scan',
      errors: '["Missing texture materials/clouds.png","Missing shader effects/blur"]',
      tested_at: 1764100000000,
    },
    {
      wallpaper_id: 'steam:3785631484',
      status: 'major',
      source: 'manual',
      errors: '[]',
      tested_at: 1764300000000,
    },
    {
      wallpaper_id: 'steam:octagonal',
      status: 'perfect',
      source: 'scan',
      errors: '[]',
      tested_at: 1763000000000,
    },
  ]

  it('moves user fields to wallpaper_overrides and scan fields to compatibility, by id', async () => {
    const db = await open()

    expect(await overrideRows(db)).toEqual(importedOverrides)
    expect(await compatibilityRows(db)).toEqual(importedCompatibility)
    expect(await wallpaperRows(db)).toEqual(
      [
        'steam:1111111111',
        'steam:1309433451',
        'steam:2876034520',
        'steam:3785631484',
        'steam:octagonal',
      ].map((id) => ({
        id,
        provider: 'steam',
        provider_item_id: id.slice('steam:'.length),
        kind: 'wallpaper-engine',
        on_disk: 0,
        title: null,
        last_applied_at: null,
      })),
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('WARN'),
      `Skipped 2 wallpaper override entries in ${oldFile}`,
      expect.anything(),
    )
  })

  it('keeps the later of two entries for one id, even when it has no overrides', async () => {
    const workshop = 'steamapps/workshop/content/431960/5'
    fs.writeFileSync(
      oldFile,
      JSON.stringify({
        overrides: {
          [`/old/library/${workshop}`]: { volume: 10 },
          [`/new/library/${workshop}`]: { compatibility: 'minor', autoErrors: [], lastTested: 1 },
        },
      }),
    )

    const db = await open()

    expect(await overrideRows(db)).toEqual([])
    expect((await compatibilityRows(db)).map((row) => row.wallpaper_id)).toEqual(['steam:5'])
  })

  it('keeps the row of a wallpaper the library already saved', async () => {
    const before = await open(migrationsBefore(dir, '0004'))
    await before.run(
      exec(
        `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
         VALUES ('steam:3785631484', 'steam', '3785631484', 'wallpaper-engine', 'Neon City', '/lib/3785631484', 1)`,
      ),
    )
    await close(before)

    const db = await open()

    expect(
      await db.run(exec(`SELECT title, on_disk FROM wallpapers WHERE id = 'steam:3785631484'`)),
    ).toEqual([{ title: 'Neon City', on_disk: 1 }])
    expect(await overrideRows(db)).toEqual(importedOverrides)
  })

  it('leaves the old file as it was', async () => {
    const before = fs.statSync(oldFile)

    await open()

    expect(fs.readFileSync(oldFile)).toEqual(fs.readFileSync(fixture))
    expect(fs.statSync(oldFile).mtimeMs).toBe(before.mtimeMs)
  })

  it('changes nothing when it runs again', async () => {
    const first = await open()
    await first.run(
      exec(
        `UPDATE wallpaper_overrides SET overrides = '{"volume":5}' WHERE wallpaper_id = 'steam:3785631484'`,
      ),
    )
    await first.run(
      exec(`UPDATE compatibility SET status = 'perfect' WHERE wallpaper_id = 'steam:2876034520'`),
    )
    await first.run(exec('DELETE FROM effect_sql_migrations WHERE migration_id = 4'))
    await close(first)

    const second = await open()

    const overrides = await overrideRows(second)
    expect(overrides).toHaveLength(importedOverrides.length)
    expect(overrides.find((row) => row.wallpaper_id === 'steam:3785631484')?.overrides).toBe(
      '{"volume":5}',
    )
    const compatibility = await compatibilityRows(second)
    expect(compatibility).toHaveLength(importedCompatibility.length)
    expect(compatibility.find((row) => row.wallpaper_id === 'steam:2876034520')?.status).toBe(
      'perfect',
    )
  })

  it('imports nothing when there is no old file', async () => {
    fs.rmSync(oldFile)

    const db = await open()

    expect(await overrideRows(db)).toEqual([])
    expect(await compatibilityRows(db)).toEqual([])
    expect(await overridesImportRecord(db)).toEqual([{ name: 'import_wallpaper_overrides' }])
  })

  it('leaves the database as it was when the old file is broken, and runs on the next launch', async () => {
    const before = await open(migrationsBefore(dir, '0004'))
    await before.run(insertWallpaper('steam:1'))
    await close(before)
    fs.writeFileSync(oldFile, '{"overrides": {')

    await expect(open()).rejects.toThrow()

    const after = await open(migrationsBefore(dir, '0004'))
    expect((await wallpaperRows(after)).map((row) => row.id)).toEqual(['steam:1'])
    expect(await overrideRows(after)).toEqual([])
    expect(await compatibilityRows(after)).toEqual([])
    expect(await overridesImportRecord(after)).toEqual([])
    await close(after)

    fs.copyFileSync(fixture, oldFile)
    const fixed = await open()
    expect(await overrideRows(fixed)).toEqual(importedOverrides)
  })

  it('imports a library larger than one statement can hold', async () => {
    const workshop = '/home/user/.local/share/Steam/steamapps/workshop/content/431960'
    const entries = Array.from({ length: 1200 }, (_, index) => [
      `${workshop}/${index + 1}`,
      { volume: 50, compatibility: 'perfect', autoErrors: [], lastTested: index },
    ])
    fs.writeFileSync(oldFile, JSON.stringify({ overrides: Object.fromEntries(entries) }))

    const db = await open()

    expect(await overrideRows(db)).toHaveLength(1200)
    expect(await compatibilityRows(db)).toHaveLength(1200)
  })

  it('fails on a file not shaped as the app wrote it', async () => {
    fs.writeFileSync(oldFile, '{"overrides": []}')

    await expect(open()).rejects.toThrow()
  })
})

const playlistRows = (db: Database) =>
  db.run(
    exec(
      'SELECT name, delay, time_unit, mode, play_order, update_on_pause, video_sequence, overrides, updated_at, last_applied_at FROM playlists ORDER BY name',
    ),
  )
const playlistItems = (db: Database) =>
  db.run(
    exec<{ name: string; position: number; wallpaper_id: string }>(
      'SELECT p.name, i.position, i.wallpaper_id FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id ORDER BY p.name, i.position',
    ),
  )
const playlistsImportRecord = (db: Database) =>
  db.run(exec(`SELECT name FROM completed_imports WHERE name = 'steam_playlists'`))

describe('import steam_playlists', () => {
  const fixture = path.join(__dirname, 'fixtures', 'steam-config.json')
  const now = 1764600000000
  let dir: string
  let filename: string
  let steamLibrary: string
  let steamConfig: string
  const opened: Database[] = []

  const open = async (
    imports = appImports([path.join(dir, 'none'), steamLibrary], dir),
    migrations = appMigrations(dir),
  ) => {
    const db = await openDatabase({ filename, migrations, imports })
    opened.push(db)
    return db
  }
  const close = (db: Database) => {
    opened.splice(opened.indexOf(db), 1)
    return db.close()
  }
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(Date, 'now').mockReturnValue(now)
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-import-'))
    filename = path.join(dir, 'library.db')
    // Steam's config lives in a Steam library, not beside library.db
    steamLibrary = path.join(dir, 'steam')
    steamConfig = path.join(steamLibrary, 'steamapps/common/wallpaper_engine/config.json')
    fs.mkdirSync(path.dirname(steamConfig), { recursive: true })
    fs.copyFileSync(fixture, steamConfig)
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const importedPlaylists = [
    {
      name: 'Empty',
      delay: 1,
      time_unit: 'seconds',
      mode: 'timer',
      play_order: 'sequential',
      update_on_pause: 0,
      video_sequence: 0,
      overrides: null,
      updated_at: now,
      last_applied_at: null,
    },
    {
      name: 'Evenings',
      delay: 30,
      time_unit: 'minutes',
      mode: 'timer',
      play_order: 'sequential',
      update_on_pause: 1,
      video_sequence: 0,
      overrides: '{"volume":20,"disableParallax":true}',
      updated_at: 1764400000001,
      last_applied_at: 1764500000000,
    },
    {
      name: 'Random Mix',
      delay: 0.5,
      time_unit: 'seconds',
      mode: 'timer',
      play_order: 'random',
      update_on_pause: 0,
      video_sequence: 1,
      overrides: null,
      updated_at: now,
      last_applied_at: null,
    },
  ]

  const importedItems = [
    { name: 'Evenings', position: 0, wallpaper_id: 'steam:3785631484' },
    { name: 'Evenings', position: 1, wallpaper_id: 'steam:2876034520' },
    { name: 'Evenings', position: 2, wallpaper_id: 'steam:octagonal' },
    // Not installed: it keeps its place
    { name: 'Evenings', position: 3, wallpaper_id: 'steam:1111111111' },
    // Windows paths from Wallpaper Engine under Proton, to a file in the folder
    { name: 'Random Mix', position: 0, wallpaper_id: 'steam:2876034520' },
    { name: 'Random Mix', position: 1, wallpaper_id: 'steam:1309433451' },
    { name: 'Random Mix', position: 2, wallpaper_id: 'steam:3785631484' },
    { name: 'Random Mix', position: 3, wallpaper_id: 'steam:2876034520' },
  ]

  it('imports each playlist with a new id, its settings, and its items in order by wallpaper id', async () => {
    const db = await open()

    expect(await playlistRows(db)).toEqual(importedPlaylists)
    expect(await playlistItems(db)).toEqual(importedItems)
    const ids = await db.run(exec<{ id: string }>('SELECT id FROM playlists'))
    expect(new Set(ids.map((row) => row.id)).size).toBe(3)
    for (const { id } of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('gives each wallpaper a row of its own, not on disk, for the next scan to fill in', async () => {
    const db = await open()

    expect(await wallpaperRows(db)).toEqual(
      [
        'steam:1111111111',
        'steam:1309433451',
        'steam:2876034520',
        'steam:3785631484',
        'steam:octagonal',
      ].map((id) => ({
        id,
        provider: 'steam',
        provider_item_id: id.slice('steam:'.length),
        kind: 'wallpaper-engine',
        on_disk: 0,
        title: null,
        last_applied_at: null,
      })),
    )
  })

  it('logs and counts the playlists and items it skips', async () => {
    await open()

    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('WARN'),
      `Skipped 3 playlists in ${steamConfig}`,
      expect.anything(),
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('WARN'),
      `Skipped 2 playlist items in ${steamConfig}`,
      expect.anything(),
    )
  })

  it('keeps the row of a wallpaper the library already saved', async () => {
    const before = await open({})
    await before.run(
      exec(
        `INSERT INTO wallpapers (id, provider, provider_item_id, kind, title, path, on_disk)
         VALUES ('steam:3785631484', 'steam', '3785631484', 'wallpaper-engine', 'Neon City', '/lib/3785631484', 1)`,
      ),
    )
    await close(before)

    const db = await open()

    expect(
      await db.run(exec(`SELECT title, on_disk FROM wallpapers WHERE id = 'steam:3785631484'`)),
    ).toEqual([{ title: 'Neon City', on_disk: 1 }])
    expect(await playlistItems(db)).toEqual(importedItems)
  })

  it("leaves Steam's config as it was", async () => {
    const before = fs.statSync(steamConfig)

    await open()

    expect(fs.readFileSync(steamConfig)).toEqual(fs.readFileSync(fixture))
    expect(fs.statSync(steamConfig).mtimeMs).toBe(before.mtimeMs)
    expect(fs.readdirSync(path.dirname(steamConfig))).toEqual(['config.json'])
  })

  it('changes nothing when it runs again', async () => {
    const first = await open()
    await first.run(exec(`UPDATE playlists SET delay = 9 WHERE name = 'Evenings'`))
    await first.run(
      exec(
        `DELETE FROM playlist_items WHERE position = 3 AND playlist_id = (SELECT id FROM playlists WHERE name = 'Evenings')`,
      ),
    )
    await first.run(exec(`DELETE FROM completed_imports WHERE name = 'steam_playlists'`))
    const ids = await first.run(exec('SELECT id, name FROM playlists ORDER BY name'))
    await close(first)

    const second = await open()

    expect(await second.run(exec('SELECT id, name FROM playlists ORDER BY name'))).toEqual(ids)
    expect((await playlistRows(second)).find((row) => row.name === 'Evenings')?.delay).toBe(9)
    expect(await playlistItems(second)).toEqual(
      importedItems.filter((item) => !(item.name === 'Evenings' && item.position === 3)),
    )
  })

  it('imports nothing without a Steam config, or when it has no playlists', async () => {
    const none = await open(appImports([], dir))
    expect(await playlistRows(none)).toEqual([])
    expect(await playlistsImportRecord(none)).toEqual([{ name: 'steam_playlists' }])
    await close(none)
    fs.rmSync(filename)

    fs.rmSync(steamConfig)
    const missing = await open()
    expect(await playlistRows(missing)).toEqual([])
    await close(missing)
    fs.rmSync(filename)

    fs.writeFileSync(steamConfig, '{"steamuser": {"general": {}}}')
    const empty = await open()
    expect(await playlistRows(empty)).toEqual([])
  })

  it('opens the database without it when the Steam config is broken, and imports once it reads again', async () => {
    const before = await open({})
    await before.run(insertWallpaper('steam:1'))
    await close(before)
    fs.writeFileSync(steamConfig, '{"steamuser": {')

    const broken = await open()

    expect((await wallpaperRows(broken)).map((row) => row.id)).toEqual(['steam:1'])
    expect(await playlistRows(broken)).toEqual([])
    expect(await playlistsImportRecord(broken)).toEqual([])
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('ERROR'),
      'Import steam_playlists failed; it runs again on the next launch',
      expect.anything(),
      expect.anything(),
    )
    await close(broken)

    fs.copyFileSync(fixture, steamConfig)
    const fixed = await open()
    expect(await playlistItems(fixed)).toEqual(importedItems)
    expect(await playlistsImportRecord(fixed)).toEqual([{ name: 'steam_playlists' }])
    await close(fixed)

    // Done once: a later launch, even with other playlists in the file, imports nothing
    fs.writeFileSync(
      steamConfig,
      JSON.stringify({ steamuser: { general: { playlists: [{ name: 'Later', items: [] }] } } }),
    )
    const later = await open()
    expect((await playlistRows(later)).map((row) => row.name)).toEqual(
      importedPlaylists.map((row) => row.name),
    )
  })

  it('stays owed when the Steam libraries could not be found, and imports once they are', async () => {
    const unknown = await open(appImports(null, dir))
    expect(await playlistRows(unknown)).toEqual([])
    expect(await playlistsImportRecord(unknown)).toEqual([])
    await close(unknown)

    const found = await open()
    expect(await playlistItems(found)).toEqual(importedItems)
    expect(await playlistsImportRecord(found)).toEqual([{ name: 'steam_playlists' }])
  })

  it('records nothing when the config is not shaped as Steam writes it', async () => {
    fs.writeFileSync(steamConfig, '{"steamuser": {"general": {"playlists": {}}}}')

    const db = await open()

    expect(await playlistRows(db)).toEqual([])
    expect(await wallpaperRows(db)).toEqual([])
    expect(await playlistsImportRecord(db)).toEqual([])
  })

  it('imports a playlist larger than one statement can hold', async () => {
    const workshop = '/home/user/.local/share/Steam/steamapps/workshop/content/431960'
    const items = Array.from({ length: 1200 }, (_, index) => `${workshop}/${index + 1}`)
    fs.writeFileSync(
      steamConfig,
      JSON.stringify({ steamuser: { general: { playlists: [{ name: 'Everything', items }] } } }),
    )

    const db = await open()

    const rows = await playlistItems(db)
    expect(rows).toHaveLength(1200)
    expect(rows.at(-1)).toEqual({ name: 'Everything', position: 1199, wallpaper_id: 'steam:1200' })
  })
})

const screenRows = (db: Database) =>
  db.run(
    exec<{
      screen: string
      wallpaper_id: string
      playlist: string | null
      options: string
      paused: number
      updated_at: number
    }>(
      `SELECT s.screen, s.wallpaper_id, p.name AS playlist, s.options, s.paused, s.updated_at
       FROM screen_state s LEFT JOIN playlists p ON p.id = s.playlist_id ORDER BY s.screen`,
    ),
  )
const importsDone = (db: Database) =>
  db.run(exec<{ name: string }>('SELECT name FROM completed_imports ORDER BY name'))
describe('import saved_screens', () => {
  const screensFixture = path.join(__dirname, 'fixtures', 'active-wallpapers.json')
  const steamFixture = path.join(__dirname, 'fixtures', 'steam-config.json')
  const now = 1764600000000
  let dir: string
  let filename: string
  let oldFile: string
  let steamConfig: string
  const opened: Database[] = []

  const open = async (migrations = appMigrations(dir)) => {
    const db = await openDatabase({
      filename,
      migrations,
      imports: appImports([path.join(dir, 'steam')], dir),
    })
    opened.push(db)
    return db
  }
  const close = (db: Database) => {
    opened.splice(opened.indexOf(db), 1)
    return db.close()
  }
  // Each screen's options as the fixture saved them
  const fixtureOptions: Record<string, unknown> = JSON.parse(
    fs.readFileSync(screensFixture, 'utf-8'),
  ).activeWallpapers
  const row = (
    screen: string,
    wallpaperId: string,
    playlist: string | null = null,
    paused = 0,
  ) => ({
    screen,
    wallpaper_id: wallpaperId,
    playlist,
    options: JSON.stringify(fixtureOptions[screen]),
    paused,
    updated_at: now,
  })

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(Date, 'now').mockReturnValue(now)
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-import-'))
    filename = path.join(dir, 'library.db')
    oldFile = path.join(dir, 'active-wallpapers.json')
    fs.copyFileSync(screensFixture, oldFile)
    steamConfig = path.join(dir, 'steam/steamapps/common/wallpaper_engine/config.json')
    fs.mkdirSync(path.dirname(steamConfig), { recursive: true })
    fs.copyFileSync(steamFixture, steamConfig)
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((db) => db.close()))
    fs.rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('saves each screen by wallpaper id, its playlist by id, its options and its paused mark', async () => {
    const db = await open()

    expect(await screenRows(db)).toEqual([
      row('DP-1', 'steam:3785631484'),
      // Playlist Gone is not in Steam's config: the screen keeps its wallpaper
      row('DP-2', 'steam:5555555555'),
      row('HDMI-A-1', 'steam:2876034520', null, 1),
      // Saved with no folder: it names its playlist's first item
      row('default', 'steam:2876034520', 'Random Mix'),
      row('eDP-1', 'steam:octagonal', 'Evenings', 1),
    ])
    expect(await importsDone(db)).toEqual([{ name: 'saved_screens' }, { name: 'steam_playlists' }])
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('WARN'),
      `Skipped 2 screens in ${oldFile}`,
      expect.anything(),
    )
  })

  it('gives a wallpaper the library has no row for one with only its id and kind', async () => {
    const db = await open()

    expect(await wallpaperRows(db)).toContainEqual({
      id: 'steam:5555555555',
      provider: 'steam',
      provider_item_id: '5555555555',
      kind: 'wallpaper-engine',
      on_disk: 0,
      title: null,
      last_applied_at: null,
    })
  })

  it('keeps playlist screens on their wallpaper while the playlist import is still owed', async () => {
    fs.writeFileSync(steamConfig, '{"steamuser": {')

    const db = await open()

    expect(await screenRows(db)).toEqual([
      row('DP-1', 'steam:3785631484'),
      row('DP-2', 'steam:5555555555'),
      row('HDMI-A-1', 'steam:2876034520', null, 1),
      // The window named no folder and its playlist is not there, so there is nothing to name
      row('eDP-1', 'steam:octagonal', null, 1),
    ])
    expect(await importsDone(db)).toEqual([{ name: 'saved_screens' }])
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('WARN'),
      `Skipped 3 screens in ${oldFile}`,
      expect.anything(),
    )
  })

  it('reads a playlist older versions saved under activePlaylist', async () => {
    fs.writeFileSync(
      oldFile,
      JSON.stringify({
        activeWallpapers: { 'eDP-1': { backgroundId: '' } },
        activePlaylist: { name: 'Evenings', screen: 'eDP-1' },
      }),
    )

    const db = await open()

    expect(
      (await screenRows(db)).map(({ screen, wallpaper_id, playlist }) => [
        screen,
        wallpaper_id,
        playlist,
      ]),
    ).toEqual([['eDP-1', 'steam:3785631484', 'Evenings']])
  })

  it('leaves the old file as it was', async () => {
    const before = fs.statSync(oldFile)

    await open()

    expect(fs.readFileSync(oldFile)).toEqual(fs.readFileSync(screensFixture))
    expect(fs.statSync(oldFile).mtimeMs).toBe(before.mtimeMs)
  })

  it('changes nothing when it runs again', async () => {
    const first = await open()
    await first.run(exec(`UPDATE screen_state SET paused = 1 WHERE screen = 'DP-1'`))
    await first.run(exec(`DELETE FROM screen_state WHERE screen = 'DP-2'`))
    await first.run(exec(`DELETE FROM completed_imports WHERE name = 'saved_screens'`))
    const before = await screenRows(first)
    await close(first)

    const second = await open()

    // DP-2 was gone, so it is imported again; the rest stay as they were
    expect(await screenRows(second)).toEqual([
      before[0],
      row('DP-2', 'steam:5555555555'),
      ...before.slice(1),
    ])
  })

  it('imports nothing when there is no old file', async () => {
    fs.rmSync(oldFile)

    const db = await open(schemaOnly(dir))

    expect(await screenRows(db)).toEqual([])
    expect(await importsDone(db)).toEqual([{ name: 'saved_screens' }, { name: 'steam_playlists' }])
  })

  it('leaves the database as it was when the old file is broken, and runs on the next launch', async () => {
    fs.writeFileSync(oldFile, '{"activeWallpapers": [')
    // Without migration 0002, which reads the same file and would keep the database closed
    const broken = await open(schemaOnly(dir))
    const wallpapers = await wallpaperRows(broken)

    expect(await screenRows(broken)).toEqual([])
    expect(await importsDone(broken)).toEqual([{ name: 'steam_playlists' }])
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('ERROR'),
      'Import saved_screens failed; it runs again on the next launch',
      expect.anything(),
      expect.anything(),
    )
    await close(broken)

    fs.writeFileSync(oldFile, '{"activeWallpapers": []}')
    const misshapen = await open(schemaOnly(dir))
    expect(await screenRows(misshapen)).toEqual([])
    expect(await wallpaperRows(misshapen)).toEqual(wallpapers)
    await close(misshapen)

    fs.copyFileSync(screensFixture, oldFile)
    const fixed = await open(schemaOnly(dir))
    expect(await screenRows(fixed)).toHaveLength(5)
  })
})
