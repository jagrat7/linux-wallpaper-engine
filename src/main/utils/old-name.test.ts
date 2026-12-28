import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { DatabaseService } from '../services/database/database'
import { claimDataFolder } from './old-name'
import { createTestEnv } from '#test/helpers/test-env'

// The move from the app's old name, on real folders. Only Electron's single-instance lock is
// stood in for: a lock is a file in the data folder, as Chromium's is

const env = createTestEnv()
afterAll(() => env.dispose())

const OLD = 'Linux Wallpaper Engine'
const NEW = 'wallpaperx'

let count = 0
const newMachine = () => {
  const home = path.join(env.root, `move-${count++}`)
  const appData = path.join(home, '.config')
  const autostart = path.join(appData, 'autostart')
  fs.mkdirSync(autostart, { recursive: true })
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(appData, file)), { recursive: true })
    fs.writeFileSync(path.join(appData, file), text)
  }
  const read = (file: string) => fs.readFileSync(path.join(appData, file), 'utf8')

  /** One start of the app, and what it used. It quits again unless `keepRunning`. */
  const start = ({ keepRunning = false } = {}) => {
    let userData = ''
    let held: string | null = null
    const lockFile = () => path.join(userData, 'lock')
    const primary = Effect.runSync(
      claimDataFolder(
        {
          getPath: (name) => (name === 'home' ? home : appData),
          setPath: (_name, folder) => {
            userData = folder
          },
          requestSingleInstanceLock: () => {
            if (fs.existsSync(lockFile())) return false
            fs.mkdirSync(userData, { recursive: true })
            fs.writeFileSync(lockFile(), '')
            held = lockFile()
            return true
          },
          releaseSingleInstanceLock: () => {
            if (held) fs.rmSync(held)
            held = null
          },
        },
        {},
      ),
    )
    if (held && !keepRunning) fs.rmSync(held)
    return { primary, folder: path.basename(userData) }
  }
  return { home, appData, autostart, write, read, start }
}

const isLink = (file: string) => fs.lstatSync(file).isSymbolicLink()

describe('claimDataFolder', () => {
  it('starts a new install under the new name only', () => {
    const machine = newMachine()
    expect(machine.start()).toEqual({ primary: true, folder: NEW })
    expect(fs.readdirSync(machine.appData).toSorted()).toEqual(['autostart', NEW])
  })

  it('moves the old folder once, and leaves nothing of the old name after the next start', () => {
    const machine = newMachine()
    machine.write(`${OLD}/settings.json`, '{"volume":40}')
    machine.write(`${OLD}/downloads/dharmx/a.png`, 'image')

    expect(machine.start()).toEqual({ primary: true, folder: NEW })
    expect(machine.read(`${NEW}/settings.json`)).toBe('{"volume":40}')
    // A program that still has a path under the old name finds the file
    expect(isLink(path.join(machine.appData, OLD))).toBe(true)
    expect(machine.read(`${OLD}/downloads/dharmx/a.png`)).toBe('image')

    machine.write(`${NEW}/settings.json`, '{"volume":50}')
    expect(machine.start()).toEqual({ primary: true, folder: NEW })
    expect(fs.readdirSync(machine.appData)).not.toContain(OLD)
    expect(machine.read(`${NEW}/settings.json`)).toBe('{"volume":50}')
  })

  it('moves an old folder that is empty', () => {
    const machine = newMachine()
    fs.mkdirSync(path.join(machine.appData, OLD))
    expect(machine.start()).toEqual({ primary: true, folder: NEW })
  })

  it('finishes a move that stopped after the rename', () => {
    const machine = newMachine()
    machine.write(
      `${NEW}/settings.json`,
      JSON.stringify({ assetsDir: path.join(machine.appData, OLD) }),
    )
    machine.write(`autostart/${OLD}.desktop`, 'entry')
    expect(machine.start()).toEqual({ primary: true, folder: NEW })
    expect(JSON.parse(machine.read(`${NEW}/settings.json`))).toEqual({
      assetsDir: path.join(machine.appData, NEW),
    })
    expect(fs.readdirSync(machine.autostart)).toEqual([`${NEW}.desktop`])
  })

  it('keeps a new folder that has data, and leaves the old one alone', () => {
    const machine = newMachine()
    machine.write(`${OLD}/settings.json`, '{"volume":1}')
    machine.write(`${NEW}/settings.json`, '{"volume":2}')
    expect(machine.start()).toEqual({ primary: true, folder: NEW })
    expect(machine.read(`${OLD}/settings.json`)).toBe('{"volume":1}')
    expect(machine.read(`${NEW}/settings.json`)).toBe('{"volume":2}')
  })

  it('leaves everything to an old version that is still running', () => {
    const machine = newMachine()
    machine.write(`${OLD}/settings.json`, '{}')
    machine.write(`${OLD}/lock`, '')
    machine.write(`autostart/${OLD}.desktop`, 'entry')
    expect(machine.start().primary).toBe(false)
    expect(isLink(path.join(machine.appData, OLD))).toBe(false)
    expect(fs.existsSync(path.join(machine.appData, NEW))).toBe(false)
    expect(fs.readdirSync(machine.autostart)).toEqual([`${OLD}.desktop`])
  })

  it('keeps the link while the instance that moved the folder runs', () => {
    const machine = newMachine()
    machine.write(`${OLD}/settings.json`, '{}')
    machine.start({ keepRunning: true })
    expect(machine.start().primary).toBe(false)
    expect(isLink(path.join(machine.appData, OLD))).toBe(true)
  })

  it('keeps using the old folder when it cannot be renamed', () => {
    const machine = newMachine()
    machine.write(`${OLD}/settings.json`, '{"volume":40}')
    fs.chmodSync(machine.appData, 0o555)
    try {
      expect(machine.start()).toEqual({ primary: true, folder: OLD })
    } finally {
      fs.chmodSync(machine.appData, 0o755)
    }
    expect(machine.start()).toEqual({ primary: true, folder: NEW })
    expect(machine.read(`${NEW}/settings.json`)).toBe('{"volume":40}')
  })

  it('points saved folders inside the old one at the new one, and no others', () => {
    const machine = newMachine()
    const folder = (name: string) => path.join(machine.appData, name)
    const saved = {
      localFolders: [`${folder(OLD)}/downloads/dharmx`, `${folder(OLD)} pictures`, '/pictures'],
      assetsDir: folder(OLD),
    }
    machine.write(`${OLD}/settings.json`, JSON.stringify(saved, null, 2))
    machine.start()
    expect(JSON.parse(machine.read(`${NEW}/settings.json`))).toEqual({
      localFolders: [`${folder(NEW)}/downloads/dharmx`, `${folder(OLD)} pictures`, '/pictures'],
      assetsDir: folder(NEW),
    })
  })

  it('leaves the settings alone while the old folder stays in use', () => {
    const machine = newMachine()
    const saved = JSON.stringify({ assetsDir: path.join(machine.appData, OLD) })
    machine.write(`${OLD}/settings.json`, saved)
    fs.chmodSync(machine.appData, 0o555)
    try {
      machine.start()
    } finally {
      fs.chmodSync(machine.appData, 0o755)
    }
    expect(machine.read(`${OLD}/settings.json`)).toBe(saved)
  })

  it('removes the old caches', () => {
    const cache = path.join(env.home, '.cache')
    for (const name of ['linux-wallpaper-engine/awww', 'linux-wallpaper-engine-updater/pending'])
      fs.mkdirSync(path.join(cache, name), { recursive: true })
    newMachine().start()
    expect(fs.readdirSync(cache).filter((name) => name.startsWith('linux-'))).toEqual([])
  })
})

/** The rows the last of `statements` gives, in the database of `folder` opened as main.ts does. */
const inDatabase = (folder: string, ...statements: string[]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const database = yield* DatabaseService
      yield* database.open({ filename: path.join(folder, 'library.db'), steamLibraries: [] })
      return yield* database.run(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          let rows: readonly unknown[] = []
          for (const statement of statements) rows = yield* sql.unsafe(statement)
          return rows
        }),
      )
    }).pipe(Effect.provide(DatabaseService.layer)),
  )

describe('the database after the move', () => {
  it('keeps the paths into an old folder that was not moved', async () => {
    const machine = newMachine()
    const [old, folder] = [OLD, NEW].map((name) => path.join(machine.appData, name))
    fs.mkdirSync(old)
    await inDatabase(
      old,
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, preview)
       VALUES ('local:${old}/a.png', 'local', '${old}/a.png', 'image', '${old}/a.png', NULL)`,
    )
    // A database under the new name whose move is still owed, beside an old folder with data
    fs.renameSync(old, folder)
    machine.write(`${OLD}/a.png`, 'image')
    machine.start()
    expect(await inDatabase(folder, `SELECT id, path FROM wallpapers`)).toEqual([
      { id: `local:${old}/a.png`, path: `${old}/a.png` },
    ])
  })

  it('has the new paths everywhere, in ids that other rows point at too', async () => {
    const machine = newMachine()
    const [from, to] = [OLD, NEW].map((name) => path.join(machine.appData, name))
    fs.mkdirSync(from, { recursive: true })
    await inDatabase(
      from,
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, preview)
       VALUES ('local:${from}/a.png', 'local', '${from}/a.png', 'image', '${from}/a.png', NULL),
              ('local:/pictures/b.png', 'local', '/pictures/b.png', 'image', '/pictures/b.png', NULL)`,
      `INSERT INTO screen_state (screen, wallpaper_id, options, updated_at)
       VALUES ('DP-1', 'local:${from}/a.png', '{"dir":"${from}/x"}', 1)`,
    )

    machine.start()
    expect(
      await inDatabase(to, `SELECT id, provider_item_id, path FROM wallpapers ORDER BY id DESC`),
    ).toEqual([
      { id: `local:${to}/a.png`, provider_item_id: `${to}/a.png`, path: `${to}/a.png` },
      {
        id: 'local:/pictures/b.png',
        provider_item_id: '/pictures/b.png',
        path: '/pictures/b.png',
      },
    ])
    expect(await inDatabase(to, `SELECT wallpaper_id, options FROM screen_state`)).toEqual([
      { wallpaper_id: `local:${to}/a.png`, options: `{"dir":"${to}/x"}` },
    ])
  })
})
