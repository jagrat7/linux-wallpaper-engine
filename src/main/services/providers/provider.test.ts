import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { ProviderId } from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

// --- Mocks ---------------------------------------------------------------

const { mockProviders, mockEmit } = vi.hoisted(() => ({
  mockEmit: vi.fn(),
  // Two providers, each answering with what it remembers
  mockProviders: [
    { descriptor: { id: 'steam' }, query: vi.fn() },
    { descriptor: { id: 'local' }, query: vi.fn() },
  ],
}))

vi.mock('../invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('./steam/steam', () => ({ steamProvider: mockProviders[0] }))

import { appMigrations, databaseService } from '../database/database'
import {
  PROVIDERS,
  claimWallpaper,
  findWallpapers,
  readLibrary,
  readOverrides,
  refreshLibrary,
  saveOverrides,
  stampApplied,
} from './provider'

// The list holds only Steam until a second provider exists; the library must already merge several
if (PROVIDERS.length === 1) Reflect.apply(Array.prototype.push, PROVIDERS, [mockProviders[1]])

const libraryItem = (id: string, title: string, provider: ProviderId = 'steam'): Wallpaper => ({
  id,
  provider,
  kind: 'wallpaper-engine',
  title,
  author: 'Author',
  type: 'scene',
  thumbnail: `/thumbs/${id}.jpg`,
  resolution: { width: 1920, height: 1080 },
  fileSize: 0,
  dateAdded: 0,
  tags: [],
  installed: true,
  path: `/library/${id}`,
})

const exec = <A extends object = Record<string, unknown>>(statement: string) =>
  databaseService.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<A>(statement)
    }),
  )

const libraryRows = () =>
  exec<{ id: string; on_disk: number; title: string | null; last_applied_at: number | null }>(
    'SELECT id, on_disk, title, last_applied_at FROM wallpapers ORDER BY id',
  )

const titles = (wallpapers: Wallpaper[]) => wallpapers.map((w) => w.title)

// A database that cannot be opened, as when its file is damaged
const breakDatabase = async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await databaseService.close()
  await databaseService
    .open({ filename: ':memory:', migrations: { '0001_broken': Effect.fail('broken') } })
    .catch(() => {})
}

beforeEach(async () => {
  vi.clearAllMocks()
  // A new in-memory library for each test; no old JSON files to import
  await databaseService.open({ filename: ':memory:', migrations: appMigrations('/nowhere') })
  mockProviders[0].query.mockResolvedValue([libraryItem('2', 'river'), libraryItem('1', 'Lake')])
  mockProviders[1].query.mockResolvedValue([libraryItem('3', 'Meadow', 'local')])
})

afterEach(() => databaseService.close())

// --- Tests ---------------------------------------------------------------

describe('readLibrary', () => {
  it('saves what every provider found and answers by title', async () => {
    const wallpapers = await readLibrary()

    expect(titles(wallpapers)).toEqual(['Lake', 'Meadow', 'river'])
    expect(wallpapers[0]).toEqual(libraryItem('1', 'Lake'))
    expect(await libraryRows()).toEqual([
      { id: 'local:3', on_disk: 1, title: 'Meadow', last_applied_at: null },
      { id: 'steam:1', on_disk: 1, title: 'Lake', last_applied_at: null },
      { id: 'steam:2', on_disk: 1, title: 'river', last_applied_at: null },
    ])
    for (const provider of mockProviders) expect(provider.query).toHaveBeenCalledWith()
  })

  it('answers from the database once it lists wallpapers, then announces what the scan changed', async () => {
    await readLibrary()
    mockEmit.mockClear()
    const localScan = Promise.withResolvers<Wallpaper[]>()
    mockProviders[1].query.mockReturnValue(localScan.promise)
    mockProviders[0].query.mockResolvedValue([libraryItem('2', 'river'), libraryItem('1', 'Lake')])

    expect(titles(await readLibrary())).toEqual(['Lake', 'Meadow', 'river'])
    expect(mockEmit).not.toHaveBeenCalled()

    localScan.resolve([libraryItem('3', 'Meadow', 'local'), libraryItem('4', 'Pond', 'local')])
    await vi.waitFor(() => expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers'))
    expect(titles(await readLibrary())).toEqual(['Lake', 'Meadow', 'Pond', 'river'])
  })

  it('keeps a wallpaper whose files are gone off disk, with its history, until it comes back', async () => {
    await readLibrary()
    await stampApplied('steam:2')

    mockProviders[0].query.mockResolvedValue([libraryItem('1', 'Lake')])
    refreshLibrary()

    expect(titles(await readLibrary())).toEqual(['Lake', 'Meadow'])
    expect(await libraryRows()).toContainEqual({
      id: 'steam:2',
      on_disk: 0,
      title: 'river',
      last_applied_at: expect.any(Number),
    })

    mockProviders[0].query.mockResolvedValue([libraryItem('2', 'river'), libraryItem('1', 'Lake')])
    refreshLibrary()

    const wallpapers = await readLibrary()
    expect(titles(wallpapers)).toEqual(['Lake', 'Meadow', 'river'])
    expect(wallpapers.find((w) => w.id === '2')?.lastAppliedAt).toEqual(expect.any(Number))
  })

  it('saves a wallpaper whose project.json holds the wrong types', async () => {
    const odd = { ...libraryItem('5', 'x'), title: 1999, tags: ['Nature', 7], dateAdded: 1.5 }
    mockProviders[0].query.mockResolvedValue([odd])

    const wallpapers = await readLibrary()

    expect(wallpapers.find((w) => w.id === '5')).toMatchObject({
      title: '1999',
      tags: ['Nature'],
      dateAdded: 2,
    })
  })

  it('leaves out a provider whose first scan fails, and keeps what it saved when a later one does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockProviders[1].query.mockRejectedValue(new Error('disk gone'))
    expect(titles(await readLibrary())).toEqual(['Lake', 'river'])

    mockProviders[1].query.mockResolvedValue([libraryItem('3', 'Meadow', 'local')])
    expect(titles(await readLibrary({ settled: true }))).toEqual(['Lake', 'Meadow', 'river'])

    mockProviders[1].query.mockRejectedValue(new Error('disk gone'))
    refreshLibrary()
    expect(titles(await readLibrary())).toEqual(['Lake', 'Meadow', 'river'])
  })

  it('answers a settled read with what is on disk now', async () => {
    await readLibrary()
    mockProviders[0].query.mockResolvedValue([])

    expect(titles(await readLibrary({ settled: true }))).toEqual(['Meadow'])
  })

  it('answers from the scans when the database cannot be opened, refreshed ones too', async () => {
    await breakDatabase()

    expect(titles(await readLibrary())).toEqual(['Lake', 'Meadow', 'river'])

    mockProviders[1].query.mockResolvedValue([libraryItem('4', 'Pond', 'local')])
    refreshLibrary()

    expect(titles(await readLibrary())).toEqual(['Lake', 'Pond', 'river'])
  })

  it('scans again when a read arrives while a scan the provider has since dropped is running', async () => {
    await readLibrary()
    const stale = Promise.withResolvers<Wallpaper[]>()
    mockProviders[0].query.mockReturnValueOnce(stale.promise)
    await readLibrary()

    // The provider's watcher drops that scan and announces; the read it causes arrives mid-scan
    mockProviders[0].query.mockResolvedValue([
      libraryItem('2', 'river'),
      libraryItem('1', 'Lake'),
      libraryItem('5', 'Pond'),
    ])
    await readLibrary()
    stale.resolve([libraryItem('2', 'river'), libraryItem('1', 'Lake')])

    await vi.waitFor(async () =>
      expect((await libraryRows()).map((row) => row.id)).toContain('steam:5'),
    )
  })
})

describe('refreshLibrary', () => {
  it('starts a fresh scan of every provider without waiting, so the next read waits on it instead', async () => {
    const scan = Promise.withResolvers<Wallpaper[]>()
    mockProviders[0].query.mockReturnValue(scan.promise)

    refreshLibrary()

    for (const provider of mockProviders) {
      expect(provider.query).toHaveBeenCalledWith({ fresh: true })
    }
    const read = readLibrary()
    scan.resolve([libraryItem('9', 'Glacier')])
    expect(titles(await read)).toEqual(['Glacier', 'Meadow'])
  })
})

describe('one wallpaper', () => {
  it('gives a Workshop folder no scan has saved a row, by the id its path gives, which the next scan fills in', async () => {
    const folder = '/steam/steamapps/workshop/content/431960/777'

    expect(await claimWallpaper(folder)).toEqual({ id: 'steam:777', kind: 'wallpaper-engine' })
    expect(await findWallpapers(['steam:777'])).toEqual([
      {
        id: 'steam:777',
        kind: 'wallpaper-engine',
        folder,
        onDisk: false,
        title: null,
        thumbnail: null,
      },
    ])

    await stampApplied('steam:777')
    mockProviders[0].query.mockResolvedValue([{ ...libraryItem('777', 'Night Sky'), path: folder }])
    const wallpapers = await readLibrary()

    expect(wallpapers.find((w) => w.id === '777')?.lastAppliedAt).toBeGreaterThan(0)
  })

  it('names a saved wallpaper by its folder, whichever provider has it, and none for a folder no provider names', async () => {
    await readLibrary()

    expect(await claimWallpaper('/library/3')).toEqual({ id: 'local:3', kind: 'wallpaper-engine' })
    expect(await claimWallpaper('/somewhere/else')).toBeNull()
    expect(await libraryRows()).toHaveLength(3)
  })

  it('finds wallpapers in the order asked, files gone or not, leaving out ones it does not know', async () => {
    await readLibrary()
    mockProviders[0].query.mockResolvedValue([libraryItem('1', 'Lake')])
    await readLibrary({ settled: true })

    expect(await findWallpapers(['steam:2', 'steam:unknown', 'local:3'])).toMatchObject([
      { id: 'steam:2', folder: '/library/2', onDisk: false, title: 'river' },
      { id: 'local:3', folder: '/library/3', onDisk: true, title: 'Meadow' },
    ])
  })
})

describe('overrides', () => {
  it('saves, reads and clears a wallpaper’s overrides by its id', async () => {
    await readLibrary()
    expect(await readOverrides('steam:1')).toEqual({})

    const overrides = { volume: 40, disableMouse: true, customProperties: { speed: '2' } }
    await saveOverrides('steam:1', overrides)
    expect(await readOverrides('steam:1')).toEqual(overrides)
    expect(await readOverrides('steam:2')).toEqual({})

    await saveOverrides('steam:1', {})
    expect(await readOverrides('steam:1')).toEqual({})
    expect(await exec('SELECT * FROM wallpaper_overrides')).toEqual([])
  })

  it('leaves compatibility alone when saving and clearing overrides', async () => {
    await readLibrary()
    await exec(
      `INSERT INTO compatibility VALUES ('steam:1', 'minor', 'scan', '["missing texture"]', 5)`,
    )

    await saveOverrides('steam:1', { scaling: 'fit' })
    await saveOverrides('steam:1', {})

    expect(await exec('SELECT status, tested_at FROM compatibility')).toEqual([
      { status: 'minor', tested_at: 5 },
    ])
  })

  it('refuses to save overrides for a wallpaper it does not know', async () => {
    await expect(saveOverrides('steam:unknown', { volume: 10 })).rejects.toThrow()
  })

  it('reads an override with the wrong type as none, rather than passing it to the backend', async () => {
    await readLibrary()
    await exec(`INSERT INTO wallpaper_overrides VALUES ('steam:1', '{"volume":"loud"}', 0)`)

    expect(await readOverrides('steam:1')).toEqual({})
  })
})
