import { ChildProcess } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Wallpaper } from '../../shared/contracts/wallpaper'
import type { WallpaperKey } from '../../shared/contracts/provider'

const { mockEmit, backendInstalled } = vi.hoisted(() => ({
  mockEmit: vi.fn(),
  backendInstalled: { value: true },
}))

vi.mock('./invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('../utils/host', () => ({ hostCommandExists: async () => backendInstalled.value }))

import { appMigrations, databaseService } from './database/database'
import { compatibilityService } from './compatibility'

const exec = <A extends object = Record<string, unknown>>(statement: string) =>
  databaseService.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<A>(statement)
    }),
  )

const WORKSHOP = '/home/user/.local/share/Steam/steamapps/workshop/content/431960'

// A scanned wallpaper, as the library saves it
const saveWallpaper = (id: string, path = `${WORKSHOP}/${id}`) =>
  exec(
    `INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, on_disk)
     VALUES ('steam:${id}', 'steam', '${id}', 'wallpaper-engine', '${path}', 1)`,
  )

const compatibilityRows = () =>
  exec('SELECT wallpaper_id, status, source, errors FROM compatibility ORDER BY wallpaper_id')

// Watches a backend showing wallpaper `wallpaperId`, which the test makes write and die
const watch = (wallpaperId: WallpaperKey) => {
  const stderr = new PassThrough()
  const backend = Object.assign(new ChildProcess(), { stderr })
  compatibilityService.monitorProcess(backend, wallpaperId)
  return {
    write: (text: string) => stderr.write(text),
    exit: () => backend.emit('exit', 1, null),
    // How many of the compatibility check's listeners the backend still has
    listeners: () =>
      stderr.listenerCount('data') + backend.listenerCount('exit') + backend.listenerCount('error'),
  }
}

const libraryItem = (id: string): Pick<Wallpaper, 'id' | 'provider' | 'title' | 'path'> => ({
  id,
  provider: 'steam',
  title: `Wallpaper ${id}`,
  path: `${WORKSHOP}/${id}`,
})

beforeEach(async () => {
  vi.clearAllMocks()
  backendInstalled.value = true
  await databaseService.open({ filename: ':memory:', migrations: appMigrations('/nonexistent') })
})

afterEach(() => databaseService.close())

describe('compatibilityService, a running backend', () => {
  it('records what the backend wrote against the wallpaper id, and announces it', async () => {
    await saveWallpaper('1')
    const backend = watch('steam:1')
    backend.write('Missing texture foo.png\n')

    await vi.waitFor(async () =>
      expect(await compatibilityRows()).toEqual([
        {
          wallpaper_id: 'steam:1',
          status: 'minor',
          source: 'scan',
          errors: '["Missing texture foo.png"]',
        },
      ]),
    )
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.getCompatibilityMap')
    expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:1': 'minor' })
  })

  it('keeps the worse status when the backend fails after a clean start', async () => {
    await saveWallpaper('1')
    const backend = watch('steam:1')
    backend.write('Missing texture foo.png\n')
    await vi.waitFor(async () => expect(await compatibilityRows()).toHaveLength(1))
    backend.exit()

    await vi.waitFor(async () =>
      expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:1': 'broken' }),
    )
  })

  it('records a Steam folder no scan has saved once its apply gave it a row', async () => {
    const backend = watch('steam:77')
    backend.write('Missing texture foo.png\n')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await compatibilityRows()).toEqual([])

    // The row a recorded apply gives it, with only its id and kind
    await exec(
      `INSERT INTO wallpapers (id, provider, provider_item_id, kind) VALUES ('steam:77', 'steam', '77', 'wallpaper-engine')`,
    )
    backend.exit()

    await vi.waitFor(async () =>
      expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:77': 'broken' }),
    )
  })

  it('stops watching a wallpaper that already has a result, so its output is not kept', async () => {
    await saveWallpaper('1')
    await compatibilityService.setCompatibility('steam:1', 'perfect')

    const backend = watch('steam:1')
    backend.write('Missing texture foo.png\n')

    await vi.waitFor(() => expect(backend.listeners()).toBe(0))
  })

  it('records what a backend wrote while the check was still running', async () => {
    await saveWallpaper('1')

    const backend = watch('steam:1')
    backend.exit()

    await vi.waitFor(async () =>
      expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:1': 'broken' }),
    )
  })

  it('does not watch a wallpaper that already has a result', async () => {
    await saveWallpaper('1')
    await compatibilityService.setCompatibility('steam:1', 'perfect')
    const backend = watch('steam:1')
    backend.exit()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:1': 'perfect' })
    expect(mockEmit).not.toHaveBeenCalled()
  })

  it('does not fail the backend when the database cannot be opened', async () => {
    await databaseService.close()
    await databaseService
      .open({ filename: '/nonexistent/folder/library.db' })
      .catch(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const backend = watch('steam:1')
    backend.exit()

    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    expect(await compatibilityService.getCompatibilityMap()).toEqual({})
    error.mockRestore()
  })
})

describe('compatibilityService, the user', () => {
  it('marks a wallpaper by its id, replacing what a scan saw', async () => {
    await saveWallpaper('1')
    const backend = watch('steam:1')
    backend.write('Missing texture foo.png\n')
    await vi.waitFor(async () => expect(await compatibilityRows()).toHaveLength(1))

    await compatibilityService.setCompatibility('steam:1', 'perfect')

    expect(await compatibilityRows()).toEqual([
      { wallpaper_id: 'steam:1', status: 'perfect', source: 'manual', errors: '[]' },
    ])
  })

  it('keeps the mark when a later scan sees worse', async () => {
    await saveWallpaper('1')
    await compatibilityService.setCompatibility('steam:1', 'perfect')

    await compatibilityService.scanAll([libraryItem('1')], async () => ({
      stderr: 'Segmentation fault\n',
      exitedEarly: true,
    }))

    expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:1': 'perfect' })
  })
})

describe('compatibilityService.scanAll', () => {
  it('probes each wallpaper with no result and reports them newest first', async () => {
    await saveWallpaper('1')
    await saveWallpaper('2')
    await saveWallpaper('3')
    await compatibilityService.setCompatibility('steam:3', 'major')
    const probe = vi.fn(async (path: string) =>
      path.endsWith('/1')
        ? { stderr: 'Segmentation fault\n', exitedEarly: true }
        : { stderr: '', exitedEarly: false },
    )

    const result = await compatibilityService.scanAll(
      [libraryItem('1'), libraryItem('2'), libraryItem('3')],
      probe,
    )

    expect(result).toEqual({ total: 2, scanned: 2 })
    expect(probe.mock.calls.map(([path]) => path)).toEqual([`${WORKSHOP}/1`, `${WORKSHOP}/2`])
    const report = await compatibilityService.getScanReport()
    expect(report.map(({ wallpaperId, status, source }) => [wallpaperId, status, source])).toEqual(
      expect.arrayContaining([
        ['steam:1', 'broken', 'scan'],
        ['steam:2', 'perfect', 'scan'],
        ['steam:3', 'major', 'manual'],
      ]),
    )
    expect(report.find((entry) => entry.wallpaperId === 'steam:1')?.errors).toEqual([
      'Segmentation fault',
    ])
    const times = report.map((entry) => entry.testedAt)
    expect(times).toEqual(times.toSorted((a, b) => b - a))
  })

  it('leaves out a row whose status this version does not know', async () => {
    await saveWallpaper('1')
    await saveWallpaper('2')
    await exec(`INSERT INTO compatibility VALUES ('steam:1', 'glorious', 'scan', '[]', 1)`)
    await exec(`INSERT INTO compatibility VALUES ('steam:2', 'minor', 'scan', '[]', 2)`)

    expect(await compatibilityService.getCompatibilityMap()).toEqual({ 'steam:2': 'minor' })
  })
})
