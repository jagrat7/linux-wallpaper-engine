import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { BACKEND_NOT_INSTALLED_ERROR_MESSAGE } from '@wallpaperx/contracts/wallpaper'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { ProviderId, WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Placement, ScreenState, SupervisorResults } from '../supervisor/supervisor'
import type { Rotation } from '../../../shared/contracts/playlist'
import type { RotationCommand, RotationResult } from '../rotation/rotation'

// --- Mocks ---------------------------------------------------------------

const {
  mockPlaylistService,
  mockSupervisor,
  mockRotation,
  mockSettings,
  mockDisplays,
  mockProviders,
  mockEmit,
} = vi.hoisted(() => {
  const supervisor = {
    current: new Map<string, ScreenState>(),
    dispatch: vi.fn(),
    screens(): ReadonlyMap<string, ScreenState> {
      return this.current
    },
  }
  return {
    mockEmit: vi.fn(),
    mockPlaylistService: {
      getPlaylist: vi.fn(),
      stampLastApplied: vi.fn(),
    },
    // What each screen shows, and the commands the wallpaper service sends
    mockSupervisor: supervisor,
    // The rotating screens, and the commands sent to them. `restore` shows
    // through the supervisor, placing the screens no rotation runs on as the
    // wallpaper service says
    mockRotation: {
      current: new Map<string, Rotation>(),
      results: [] as RotationResult[],
      commands: [] as RotationCommand[],
      rotations(): ReadonlyMap<string, Rotation> {
        return this.current
      },
      async run(command: RotationCommand): Promise<RotationResult> {
        this.commands.push(command)
        if (command.kind === 'restore') {
          const shownResult = await supervisor.dispatch({
            kind: 'show',
            replace: true,
            placements: (current: ReadonlyMap<string, ScreenState>) =>
              command.others(new Map([...current].filter(([screen]) => !this.current.has(screen)))),
          })
          return { changed: [], failed: [], shown: shownResult }
        }
        return (
          this.results.shift() ?? {
            changed: 'screens' in command ? (command.screens ?? []) : [],
            failed: [],
          }
        )
      },
    },
    mockSettings: { windowMode: false, windowGeometry: '800x600', fps: 60, volume: 100 },
    mockDisplays: { detectDisplays: vi.fn() },
    // Two providers, each answering with what it remembers
    mockProviders: [
      { descriptor: { id: 'steam' }, query: vi.fn() },
      { descriptor: { id: 'local' }, query: vi.fn() },
    ],
  }
})

vi.mock('../playlists/playlist', () => ({ playlistService: mockPlaylistService }))
vi.mock('../settings', () => ({
  settingsService: { loadSettings: vi.fn(async () => mockSettings), getSetting: vi.fn() },
}))
vi.mock('../display', () => ({ displayService: mockDisplays }))
vi.mock('../supervisor/supervisor', () => ({ supervisorService: mockSupervisor }))
vi.mock('../rotation/rotation', async () => {
  const { Effect } = await import('effect')
  return {
    rotationService: {
      rotations: () => mockRotation.rotations(),
      dispatch: (command: RotationCommand) => Effect.promise(() => mockRotation.run(command)),
    },
  }
})
vi.mock('../renderers/renderer', () => ({ debugLog: {}, WINDOW_SCREEN: 'default' }))
vi.mock('../invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('../providers/provider', () => ({ PROVIDERS: mockProviders }))

// --- Fixture: one installed wallpaper, for getActive to read --------------

const library = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-library-'))
const wallpaperPath = path.join(library, 'steamapps/workshop/content/431960/111')
fs.mkdirSync(wallpaperPath, { recursive: true })
fs.writeFileSync(
  path.join(wallpaperPath, 'project.json'),
  JSON.stringify({ title: 'Forest Stream', type: 'scene', preview: 'preview.jpg' }),
)

afterEach(() => databaseService.close())
afterAll(() => fs.rmSync(library, { recursive: true, force: true }))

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

import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { appMigrations, databaseService } from '../database/database'
import { wallpaperService } from './wallpaper'

// The id the library gives the wallpaper at `backgroundId`: /library/3 is the local provider's
const idAt = (backgroundId: string): WallpaperKey =>
  backgroundId === '/library/3' ? 'local:3' : `steam:${path.basename(backgroundId)}`

const state = (backgroundId: string, live: boolean, playlistId?: string): ScreenState => ({
  item: {
    kind: 'wallpaper-engine',
    wallpaperId: idAt(backgroundId),
    options: { backgroundId },
    ...(playlistId && { playlistId }),
  },
  paused: false,
  live,
})

// Every placement the supervisor was asked to show in this test
const placed: Placement[] = []

const shown = (screens: string[]): SupervisorResults['show'] => ({
  shown: screens,
  failed: [],
  pauseFailed: [],
})

beforeEach(async () => {
  vi.clearAllMocks()
  // A new in-memory library for each test; no old JSON files to import
  await databaseService.open({ filename: ':memory:', migrations: appMigrations(library) })
  mockSettings.windowMode = false
  mockSupervisor.current = new Map()
  mockRotation.current = new Map()
  mockRotation.commands.length = 0
  mockRotation.results.length = 0
  placed.length = 0
  // Builds the placements as the supervisor does inside its queue, and shows them all
  mockSupervisor.dispatch.mockImplementation(async (command) => {
    if (command.kind !== 'show') return undefined
    const placements: Placement[] =
      typeof command.placements === 'function'
        ? await command.placements(mockSupervisor.current)
        : command.placements
    placed.push(...placements)
    return shown(placements.flatMap((placement) => placement.screens))
  })
  mockProviders[0].query.mockResolvedValue([libraryItem('2', 'river'), libraryItem('1', 'Lake')])
  mockProviders[1].query.mockResolvedValue([libraryItem('3', 'Meadow', 'local')])
})

// --- Tests ---------------------------------------------------------------

const libraryRows = () =>
  databaseService.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql<{
        id: string
        on_disk: number
        title: string
        last_applied_at: number | null
      }>`SELECT id, on_disk, title, last_applied_at FROM wallpapers ORDER BY id`
    }),
  )

const exec = <A extends object = Record<string, unknown>>(statement: string) =>
  databaseService.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe<A>(statement)
    }),
  )

const titles = (wallpapers: Wallpaper[]) => wallpapers.map((w) => w.title)

describe('wallpaperService catalog', () => {
  it('saves what every provider found and answers by title', async () => {
    const { wallpapers } = await wallpaperService.catalog()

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
    await wallpaperService.catalog()
    mockEmit.mockClear()
    const localScan = Promise.withResolvers<Wallpaper[]>()
    mockProviders[1].query.mockReturnValue(localScan.promise)
    mockProviders[0].query.mockResolvedValue([libraryItem('2', 'river'), libraryItem('1', 'Lake')])

    expect(titles((await wallpaperService.catalog()).wallpapers)).toEqual([
      'Lake',
      'Meadow',
      'river',
    ])

    localScan.resolve([libraryItem('3', 'Meadow', 'local'), libraryItem('4', 'Pond', 'local')])
    await vi.waitFor(() => expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers'))
    expect(titles((await wallpaperService.catalog()).wallpapers)).toEqual([
      'Lake',
      'Meadow',
      'Pond',
      'river',
    ])
  })

  it('announces the library when a scan changes it, and only then', async () => {
    await wallpaperService.catalog()
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers')
    mockEmit.mockClear()

    await wallpaperService.diagnose({ kind: 'invalidateCache' })

    expect(mockEmit).not.toHaveBeenCalled()
  })

  it('keeps a wallpaper whose files are gone off disk, with its history, until it comes back', async () => {
    await wallpaperService.catalog()
    await wallpaperService.apply({ kind: 'wallpaper', options: { backgroundId: '/library/2' } })

    mockProviders[0].query.mockResolvedValue([libraryItem('1', 'Lake')])
    await wallpaperService.diagnose({ kind: 'invalidateCache' })

    expect(titles((await wallpaperService.catalog()).wallpapers)).toEqual(['Lake', 'Meadow'])
    expect(await libraryRows()).toContainEqual({
      id: 'steam:2',
      on_disk: 0,
      title: 'river',
      last_applied_at: expect.any(Number),
    })

    mockProviders[0].query.mockResolvedValue([libraryItem('2', 'river'), libraryItem('1', 'Lake')])
    await wallpaperService.diagnose({ kind: 'invalidateCache' })

    const { wallpapers } = await wallpaperService.catalog()
    expect(titles(wallpapers)).toEqual(['Lake', 'Meadow', 'river'])
    expect(wallpapers.find((w) => w.id === '2')?.lastAppliedAt).toEqual(expect.any(Number))
  })

  it('saves a wallpaper whose project.json holds the wrong types', async () => {
    const odd = { ...libraryItem('5', 'x'), title: 1999, tags: ['Nature', 7], dateAdded: 1.5 }
    mockProviders[0].query.mockResolvedValue([odd])

    const { wallpapers } = await wallpaperService.catalog()

    expect(wallpapers.find((w) => w.id === '5')).toMatchObject({
      title: '1999',
      tags: ['Nature'],
      dateAdded: 2,
    })
  })

  it('leaves out a provider whose first scan fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockProviders[1].query.mockRejectedValue(new Error('disk gone'))

    const { wallpapers } = await wallpaperService.catalog()

    expect(titles(wallpapers)).toEqual(['Lake', 'river'])
  })

  it('keeps what a provider saved when a later scan of it fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await wallpaperService.catalog()
    mockProviders[1].query.mockRejectedValue(new Error('disk gone'))

    await wallpaperService.diagnose({ kind: 'invalidateCache' })

    expect(titles((await wallpaperService.catalog()).wallpapers)).toEqual([
      'Lake',
      'Meadow',
      'river',
    ])
  })

  it('asks every provider to scan again when the cache is invalidated', async () => {
    await wallpaperService.diagnose({ kind: 'invalidateCache' })

    for (const provider of mockProviders) {
      expect(provider.query).toHaveBeenCalledWith({ fresh: true })
    }
    await wallpaperService.catalog()
    expect(await libraryRows()).toHaveLength(3)
  })

  it('scans when the database cannot be opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await databaseService.close()
    await databaseService
      .open({ filename: ':memory:', migrations: { '0001_broken': Effect.fail('broken') } })
      .catch(() => {})

    const { wallpapers } = await wallpaperService.catalog()

    expect(titles(wallpapers)).toEqual(['Lake', 'Meadow', 'river'])
  })

  it('starts the fresh scans without waiting, so the next catalog read waits on them instead', async () => {
    const scan = Promise.withResolvers<Wallpaper[]>()
    mockProviders[0].query.mockReturnValue(scan.promise)

    await wallpaperService.diagnose({ kind: 'invalidateCache' })

    const read = wallpaperService.catalog()
    scan.resolve([libraryItem('9', 'Glacier')])
    expect((await read).wallpapers.map((w) => w.title)).toEqual(['Glacier', 'Meadow'])
  })

  it('does not fail when a fresh scan fails', async () => {
    mockProviders[1].query.mockRejectedValue(new Error('disk gone'))

    await expect(wallpaperService.diagnose({ kind: 'invalidateCache' })).resolves.toBeUndefined()
  })
})

describe('wallpaperService fixes from review', () => {
  it('keeps a Workshop id only for wallpapers the provider gave one, not presets', async () => {
    mockProviders[0].query.mockResolvedValue([
      { ...libraryItem('1', 'Lake'), workshopId: '1' },
      libraryItem('octagonal', 'Octagonal'),
    ])

    const { wallpapers } = await wallpaperService.catalog()

    expect(wallpapers.find((w) => w.id === '1')?.workshopId).toBe('1')
    expect(wallpapers.find((w) => w.id === 'octagonal')).not.toHaveProperty('workshopId')
  })

  it('records an apply from Workshop before any scan saved it, and keeps it once one does', async () => {
    const workshopPath = '/steam/steamapps/workshop/content/431960/777'

    await wallpaperService.apply({ kind: 'wallpaper', options: { backgroundId: workshopPath } })
    mockProviders[0].query.mockResolvedValue([
      { ...libraryItem('777', 'Night Sky'), path: workshopPath },
    ])

    const { wallpapers } = await wallpaperService.catalog()
    expect(wallpapers.find((w) => w.id === '777')?.lastAppliedAt).toBeGreaterThan(0)
  })

  it('gives a Workshop folder no scan saved its row before its backend starts, so a failed start can be recorded', async () => {
    const workshopPath = '/steam/steamapps/workshop/content/431960/888'
    let rowsAtStart: readonly unknown[] = []
    mockSupervisor.dispatch.mockImplementationOnce(async () => {
      rowsAtStart = await exec(`SELECT id, on_disk FROM wallpapers WHERE id = 'steam:888'`)
      return { shown: [], failed: [{ screens: ['eDP-1'], reason: 'failed' }], pauseFailed: [] }
    })

    await wallpaperService.apply({
      kind: 'wallpaper',
      options: { backgroundId: workshopPath, screen: 'eDP-1' },
    })

    expect(rowsAtStart).toEqual([{ id: 'steam:888', on_disk: 0 }])
  })

  it('picks a random wallpaper from what is on disk now, not from what was saved before', async () => {
    await wallpaperService.catalog()
    // The next launch: Lake and river were uninstalled while the app was closed
    mockProviders[0].query.mockResolvedValue([])
    vi.spyOn(Math, 'random').mockReturnValue(0)

    const result = await wallpaperService.apply({ kind: 'random' })

    expect(result.wallpaperTitle).toBe('Meadow')
  })

  it('answers a settled catalog read with what is on disk now', async () => {
    await wallpaperService.catalog()
    mockProviders[0].query.mockResolvedValue([])

    const { wallpapers } = await wallpaperService.catalog({ settled: true })

    expect(titles(wallpapers)).toEqual(['Meadow'])
  })

  it('refreshes from the scans when the database cannot be opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await databaseService.close()
    await databaseService
      .open({ filename: ':memory:', migrations: { '0001_broken': Effect.fail('broken') } })
      .catch(() => {})
    mockProviders[1].query.mockResolvedValue([libraryItem('4', 'Pond', 'local')])

    await expect(wallpaperService.diagnose({ kind: 'invalidateCache' })).resolves.toBeUndefined()

    expect(titles((await wallpaperService.catalog()).wallpapers)).toEqual(['Lake', 'Pond', 'river'])
  })

  it('scans again when a read arrives while a scan the provider has since dropped is running', async () => {
    await wallpaperService.catalog()
    const stale = Promise.withResolvers<Wallpaper[]>()
    mockProviders[0].query.mockReturnValueOnce(stale.promise)
    await wallpaperService.catalog()

    // The provider's watcher drops that scan and announces; the read it causes arrives mid-scan
    mockProviders[0].query.mockResolvedValue([
      libraryItem('2', 'river'),
      libraryItem('1', 'Lake'),
      libraryItem('5', 'Pond'),
    ])
    await wallpaperService.catalog()
    stale.resolve([libraryItem('2', 'river'), libraryItem('1', 'Lake')])

    await vi.waitFor(async () =>
      expect((await libraryRows()).map((row) => row.id)).toContain('steam:5'),
    )
  })
})

// One screen playing `backgroundId`, paused
const showing = (backgroundId: string) =>
  new Map([
    [
      'eDP-1',
      {
        item: {
          kind: 'wallpaper-engine' as const,
          wallpaperId: idAt(backgroundId),
          options: { backgroundId },
        },
        paused: true,
        live: true,
      },
    ],
  ])

describe('wallpaperService.getActive', () => {
  it('reads project.json for a wallpaper no scan has saved, without scanning the library', async () => {
    mockSupervisor.current = showing(wallpaperPath)

    const active = await wallpaperService.getActive()

    for (const provider of mockProviders) expect(provider.query).not.toHaveBeenCalled()
    expect(active).toEqual([
      {
        screen: 'eDP-1',
        wallpaper: { backgroundId: wallpaperPath },
        title: 'Forest Stream',
        thumbnail: path.join(wallpaperPath, 'preview.jpg'),
        paused: true,
      },
    ])
  })

  it('names a screen from the database, even once its files are gone', async () => {
    await wallpaperService.catalog()
    mockProviders[1].query.mockResolvedValue([])
    await wallpaperService.diagnose({ kind: 'invalidateCache' })
    mockSupervisor.current = showing('/library/3')

    const [active] = await wallpaperService.getActive()

    expect(active).toMatchObject({ title: 'Meadow', thumbnail: '/thumbs/3.jpg' })
  })

  it('names a playlist screen’s playlist by id', async () => {
    mockSupervisor.current = new Map([['eDP-1', state('/library/2', true, 'mix-id')]])

    const [active] = await wallpaperService.getActive()

    expect(active).toMatchObject({ screen: 'eDP-1', playlistId: 'mix-id' })
    expect(active).not.toHaveProperty('playlist')
  })

  it('leaves out screens that kept their wallpaper without a backend once restore has run', async () => {
    mockSupervisor.current = new Map([['eDP-1', state(wallpaperPath, false)]])

    // Saved screens with no session yet are about to be restored, so they still count
    expect((await wallpaperService.getActive()).map(({ screen }) => screen)).toEqual(['eDP-1'])

    mockSupervisor.dispatch.mockResolvedValueOnce({
      shown: [],
      failed: [{ screens: ['eDP-1'], reason: 'missing-backend' }],
      pauseFailed: [],
    })
    await wallpaperService.apply({ kind: 'restore' })
    mockSupervisor.current.set('HDMI-1', state(wallpaperPath, true))

    expect((await wallpaperService.getActive()).map(({ screen }) => screen)).toEqual(['HDMI-1'])
  })
})

describe('wallpaperService.apply wallpaper', () => {
  it('shows it playing on every connected screen and stamps it', async () => {
    mockDisplays.detectDisplays.mockResolvedValue([{ name: 'eDP-1' }, { name: 'HDMI-1' }])
    await wallpaperService.catalog()

    const result = await wallpaperService.apply({
      kind: 'wallpaper',
      options: { backgroundId: '/library/1' },
    })

    expect(result).toEqual({ success: true, screens: ['eDP-1', 'HDMI-1'] })
    expect(mockSupervisor.dispatch).toHaveBeenCalledExactlyOnceWith({
      kind: 'show',
      placements: [
        {
          screens: ['eDP-1', 'HDMI-1'],
          item: {
            kind: 'wallpaper-engine',
            wallpaperId: 'steam:1',
            options: expect.objectContaining({ backgroundId: '/library/1', fps: 60 }),
          },
          paused: false,
        },
      ],
    })
    const { wallpapers } = await wallpaperService.catalog()
    expect(wallpapers.find((w) => w.id === '1')?.lastAppliedAt).toBeGreaterThan(0)
    expect(wallpapers.find((w) => w.id === '2')?.lastAppliedAt).toBeUndefined()
  })

  it('refuses a folder no provider names, as a screen names its wallpaper by id', async () => {
    const result = await wallpaperService.apply({
      kind: 'wallpaper',
      options: { backgroundId: '/home/user/Pictures/forest' },
    })

    expect(result).toEqual({
      success: false,
      error: 'No provider names the wallpaper at /home/user/Pictures/forest',
    })
    expect(mockSupervisor.dispatch).not.toHaveBeenCalled()
  })

  it('puts it in the one window in window mode', async () => {
    mockSettings.windowMode = true

    await wallpaperService.apply({ kind: 'wallpaper', options: { backgroundId: wallpaperPath } })

    const [{ placements }] = mockSupervisor.dispatch.mock.lastCall ?? []
    expect(placements[0].screens).toEqual(['default'])
    expect(placements[0].item.options.windowed).toEqual({ x: 0, y: 0, width: 800, height: 600 })
  })

  it('passes a missing backend on as the message the UI looks for, without stamping', async () => {
    await wallpaperService.catalog()
    mockSupervisor.dispatch.mockResolvedValueOnce({
      shown: [],
      failed: [
        {
          screens: ['eDP-1'],
          reason: 'missing-backend',
          message: BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
        },
      ],
      pauseFailed: [],
    })

    const result = await wallpaperService.apply({
      kind: 'wallpaper',
      options: { backgroundId: '/library/1', screen: 'eDP-1' },
    })

    expect(result).toEqual({ success: false, error: BACKEND_NOT_INSTALLED_ERROR_MESSAGE })
    expect((await libraryRows()).every((row) => row.last_applied_at === null)).toBe(true)
  })
})

// A playlist as the playlist service reads it, its items by wallpaper id
const mix = (items: string[]) => ({ id: 'mix-id', name: 'Mix', items })

describe('wallpaperService.apply playlist', () => {
  it('starts one rotation per screen in one command, and stamps the playlist', async () => {
    const result = await wallpaperService.apply({
      kind: 'playlist',
      id: 'mix-id',
      screens: ['eDP-1', 'HDMI-1'],
      stampLastApplied: true,
    })

    expect(result).toEqual({ success: true, screens: ['eDP-1', 'HDMI-1'] })
    // No stop first: the start replaces what the screens showed
    expect(mockRotation.commands).toEqual([
      { kind: 'start', screens: ['eDP-1', 'HDMI-1'], playlistId: 'mix-id' },
    ])
    expect(mockSupervisor.dispatch).not.toHaveBeenCalled()
    expect(mockPlaylistService.stampLastApplied).toHaveBeenCalledWith('mix-id')
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.applied')
  })

  it('rotates in the one window in window mode', async () => {
    mockSettings.windowMode = true

    await wallpaperService.apply({
      kind: 'playlist',
      id: 'mix-id',
      screens: ['eDP-1', 'HDMI-1'],
      stampLastApplied: false,
    })

    expect(mockRotation.commands).toEqual([
      { kind: 'start', screens: ['default'], playlistId: 'mix-id' },
    ])
    expect(mockPlaylistService.stampLastApplied).not.toHaveBeenCalled()
  })

  it.each([
    ['no-playlist', 'Playlist not found'],
    ['empty-playlist', 'Playlist has no wallpapers'],
    ['nothing-playable', 'None of the playlist’s wallpapers are installed'],
    ['missing-backend', BACKEND_NOT_INSTALLED_ERROR_MESSAGE],
  ] as const)('reports a start refused as %s, and stamps nothing', async (reason, error) => {
    mockRotation.results.push({ changed: [], failed: [{ screen: 'eDP-1', reason }] })

    const result = await wallpaperService.apply({
      kind: 'playlist',
      id: 'mix-id',
      screens: ['eDP-1'],
      stampLastApplied: true,
    })

    expect(result).toEqual({ success: false, error })
    expect(mockPlaylistService.stampLastApplied).not.toHaveBeenCalled()
  })
})

describe('wallpaperService.apply restore', () => {
  it('asks the supervisor even before it has read the saved screens, which it does in its queue', async () => {
    // Nothing is known yet outside the queue
    mockSupervisor.current = new Map()
    mockSupervisor.dispatch.mockImplementationOnce(async (command) => {
      const saved = new Map([['eDP-1', { ...state('/library/1', false), paused: true }]])
      placed.push(...(await command.placements(saved)))
      return shown(['eDP-1'])
    })

    expect(await wallpaperService.apply({ kind: 'restore' })).toEqual({ success: true })
    expect(mockSupervisor.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'show', replace: true }),
    )
    expect(placed).toEqual([
      {
        screens: ['eDP-1'],
        item: expect.objectContaining({ wallpaperId: 'steam:1' }),
      },
    ])
  })
})

describe('wallpaperService.apply restore, after the library moved', () => {
  it('starts a wallpaper whose saved folder is gone from where the library finds it now', async () => {
    // Saved before the library moved; no scan has saved the new folder yet
    await exec(`INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, on_disk)
      VALUES ('steam:1', 'steam', '1', 'wallpaper-engine', '/old/library/1', 1)`)
    mockSupervisor.current = new Map([['eDP-1', state('/old/library/1', false)]])

    await wallpaperService.apply({ kind: 'restore' })

    expect(placed[0].item).toMatchObject({
      wallpaperId: 'steam:1',
      options: { backgroundId: '/library/1' },
    })
  })

  it('keeps a saved folder that is there, without scanning', async () => {
    mockSupervisor.current = new Map([['eDP-1', state(wallpaperPath, false)]])

    await wallpaperService.apply({ kind: 'restore' })

    expect(placed[0].item.options.backgroundId).toBe(wallpaperPath)
    for (const provider of mockProviders) expect(provider.query).not.toHaveBeenCalled()
  })
})

describe('wallpaperService.apply restore, on the first launch with the database', () => {
  it('scans the library before leading a saved playlist, as its imported items have no folders yet', async () => {
    // The playlist import gave the item a bare row, not on disk; no read has scanned yet
    await databaseService.run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO wallpapers (id, provider, provider_item_id, kind) VALUES ('steam:2', 'steam', '2', 'wallpaper-engine')`
      }),
    )
    mockSupervisor.current = new Map([['eDP-1', state('/old/library/2', false, 'mix-id')]])
    mockPlaylistService.getPlaylist.mockResolvedValue(mix(['steam:2']))

    await wallpaperService.apply({ kind: 'restore' })

    expect(placed[0].item.options.backgroundId).toBe('/library/2')
    expect((await libraryRows()).find((row) => row.id === 'steam:2')?.on_disk).toBe(1)
  })
})

describe('wallpaperService.apply reapply', () => {
  it('shows every screen again, replacing the rest, from the screens inside the queue', async () => {
    mockSupervisor.dispatch.mockImplementationOnce(async (command) => {
      const placements = await command.placements(
        new Map([
          [
            'eDP-1',
            {
              item: {
                kind: 'wallpaper-engine',
                wallpaperId: 'steam:111',
                options: { backgroundId: wallpaperPath, fps: 30 },
              },
              paused: true,
              live: true,
            },
          ],
        ]),
      )
      expect(command.replace).toBe(true)
      expect(placements).toEqual([
        {
          screens: ['eDP-1'],
          item: {
            kind: 'wallpaper-engine',
            wallpaperId: 'steam:111',
            options: expect.objectContaining({
              backgroundId: wallpaperPath,
              fps: 60,
              screen: 'eDP-1',
            }),
          },
        },
      ])
      return shown(['eDP-1'])
    })

    expect(await wallpaperService.apply({ kind: 'reapply' })).toEqual({ success: true })
  })

  it('leaves rotating screens to the rotation, and gives it the rest to place', async () => {
    mockSupervisor.current = new Map([
      ['eDP-1', state(wallpaperPath, true, 'mix-id')],
      ['HDMI-1', state(wallpaperPath, true)],
    ])
    mockRotation.current = new Map([
      [
        'eDP-1',
        {
          screen: 'eDP-1',
          playlistId: 'mix-id',
          wallpaperId: 'steam:111',
          phase: 'waiting',
          dueAt: 1,
          remainingMs: null,
          position: 0,
          length: 2,
        },
      ],
    ])

    await wallpaperService.apply({ kind: 'reapply' })

    expect(mockRotation.commands).toEqual([{ kind: 'restore', others: expect.any(Function) }])
    expect(placed.map((placement) => placement.screens)).toEqual([['HDMI-1']])
  })

  it('puts each screen of a playlist no rotation runs back on its own wallpaper, with the current settings', async () => {
    // The playlist showed a different wallpaper on each screen, then was deleted
    const other = path.join(library, 'steamapps/workshop/content/431960/222')
    fs.mkdirSync(other, { recursive: true })
    mockSupervisor.current = new Map([
      ['eDP-1', state(wallpaperPath, true, 'gone-id')],
      ['HDMI-1', state(other, true, 'gone-id')],
    ])
    mockPlaylistService.getPlaylist.mockResolvedValue(null)

    await wallpaperService.apply({ kind: 'reapply' })

    expect(placed).toEqual([
      {
        screens: ['eDP-1'],
        item: {
          kind: 'wallpaper-engine',
          wallpaperId: 'steam:111',
          options: expect.objectContaining({ backgroundId: wallpaperPath, fps: 60 }),
        },
      },
      {
        screens: ['HDMI-1'],
        item: {
          kind: 'wallpaper-engine',
          wallpaperId: 'steam:222',
          options: expect.objectContaining({ backgroundId: other, fps: 60 }),
        },
      },
    ])
  })
})

describe('wallpaperService.stop and setPaused', () => {
  it('stops the window too in window mode', async () => {
    mockSettings.windowMode = true
    mockSupervisor.dispatch.mockResolvedValueOnce({ stopped: ['default'] })

    expect(await wallpaperService.stop('eDP-1')).toEqual({ success: true, screens: ['default'] })
    expect(mockSupervisor.dispatch).toHaveBeenCalledWith({
      kind: 'stop',
      screens: ['eDP-1', 'default'],
    })
  })

  it('ends the rotation on the screens a wallpaper is applied to, before it shows', async () => {
    await wallpaperService.catalog({ settled: true })

    await wallpaperService.apply({
      kind: 'wallpaper',
      options: { backgroundId: '/library/1', screen: 'eDP-1' },
    })

    expect(mockRotation.commands).toEqual([{ kind: 'stop', screens: ['eDP-1'] }])
    expect(placed.map((placement) => placement.screens)).toEqual([['eDP-1']])
  })

  it('stops exactly the screens named when asked, not the window too', async () => {
    mockSettings.windowMode = true
    mockSupervisor.dispatch.mockResolvedValueOnce({ stopped: ['DP-1'] })

    await wallpaperService.stop(['DP-1'], { exact: true })

    expect(mockRotation.commands).toEqual([{ kind: 'stop', screens: ['DP-1'] }])
    expect(mockSupervisor.dispatch).toHaveBeenCalledWith({ kind: 'stop', screens: ['DP-1'] })
  })

  it('ends the rotation of a screen it stops', async () => {
    mockSupervisor.dispatch.mockResolvedValueOnce({ stopped: ['eDP-1'] })

    await wallpaperService.stop('eDP-1')

    expect(mockRotation.commands).toEqual([{ kind: 'stop', screens: ['eDP-1'] }])
  })

  it('pauses a rotating screen through its rotation and the rest through the supervisor', async () => {
    mockSupervisor.current = new Map([
      ['eDP-1', state(wallpaperPath, true, 'mix-id')],
      ['HDMI-1', state(wallpaperPath, true)],
    ])
    mockRotation.current = new Map([
      [
        'eDP-1',
        {
          screen: 'eDP-1',
          playlistId: 'mix-id',
          wallpaperId: 'steam:111',
          phase: 'waiting',
          dueAt: 1,
          remainingMs: null,
          position: 0,
          length: 1,
        },
      ],
    ])
    mockSupervisor.dispatch.mockResolvedValueOnce({ changed: ['HDMI-1'], failed: [] })

    expect(await wallpaperService.setPaused(true)).toEqual({
      success: true,
      screens: ['eDP-1', 'HDMI-1'],
    })
    expect(mockRotation.commands).toEqual([{ kind: 'pause', screens: ['eDP-1'] }])
    expect(mockSupervisor.dispatch).toHaveBeenCalledWith({ kind: 'pause', screens: ['HDMI-1'] })
  })

  it('reports screens that could not be paused', async () => {
    mockSupervisor.dispatch.mockResolvedValueOnce({ changed: ['eDP-1'], failed: ['HDMI-1'] })

    expect(await wallpaperService.setPaused(true)).toEqual({
      success: false,
      error: 'HDMI-1: process is not running',
      screens: ['eDP-1'],
    })
    expect(mockSupervisor.dispatch).toHaveBeenCalledWith({ kind: 'pause', screens: undefined })
  })
})

describe('wallpaperService.overrides', () => {
  it('saves, reads and clears a wallpaper’s overrides by its id', async () => {
    await wallpaperService.catalog()

    expect(await wallpaperService.overrides({ op: 'get', wallpaperId: 'steam:1' })).toEqual({})

    const overrides = { volume: 40, disableMouse: true, customProperties: { speed: '2' } }
    await wallpaperService.overrides({ op: 'save', wallpaperId: 'steam:1', overrides })
    expect(await wallpaperService.overrides({ op: 'get', wallpaperId: 'steam:1' })).toEqual(
      overrides,
    )
    expect(await wallpaperService.overrides({ op: 'get', wallpaperId: 'steam:2' })).toEqual({})

    await wallpaperService.overrides({ op: 'reset', wallpaperId: 'steam:1' })
    expect(await wallpaperService.overrides({ op: 'get', wallpaperId: 'steam:1' })).toEqual({})
    expect(await exec('SELECT * FROM wallpaper_overrides')).toEqual([])
  })

  it('leaves compatibility alone when saving and resetting overrides', async () => {
    await wallpaperService.catalog()
    await exec(
      `INSERT INTO compatibility VALUES ('steam:1', 'minor', 'scan', '["missing texture"]', 5)`,
    )

    await wallpaperService.overrides({
      op: 'save',
      wallpaperId: 'steam:1',
      overrides: { scaling: 'fit' },
    })
    await wallpaperService.overrides({ op: 'reset', wallpaperId: 'steam:1' })

    expect(await exec('SELECT * FROM compatibility')).toEqual([
      {
        wallpaper_id: 'steam:1',
        status: 'minor',
        source: 'scan',
        errors: '["missing texture"]',
        tested_at: 5,
      },
    ])
  })

  it('refuses to save overrides for a wallpaper it does not know', async () => {
    await expect(
      wallpaperService.overrides({
        op: 'save',
        wallpaperId: 'steam:unknown',
        overrides: { volume: 10 },
      }),
    ).rejects.toThrow()
  })

  it('reads an override with the wrong type as none, rather than passing it to the backend', async () => {
    await wallpaperService.catalog()
    await exec(`INSERT INTO wallpaper_overrides VALUES ('steam:1', '{"volume":"loud"}', 0)`)

    expect(await wallpaperService.overrides({ op: 'get', wallpaperId: 'steam:1' })).toEqual({})
  })

  it('starts a screen showing the wallpaper again when its overrides are reset', async () => {
    await wallpaperService.catalog()
    await wallpaperService.overrides({
      op: 'save',
      wallpaperId: 'steam:1',
      overrides: { volume: 10 },
    })
    mockSupervisor.dispatch.mockClear()
    mockSupervisor.current = new Map([['eDP-1', state('/library/1', true)]])

    await wallpaperService.overrides({ op: 'reset', wallpaperId: 'steam:1' })

    expect(mockSupervisor.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'show', replace: true }),
    )
  })

  it('leaves the screens alone when the wallpaper is not showing', async () => {
    await wallpaperService.catalog()
    mockSupervisor.current = new Map([['eDP-1', state('/library/2', true)]])

    await wallpaperService.overrides({ op: 'reset', wallpaperId: 'steam:1' })

    expect(mockSupervisor.dispatch).not.toHaveBeenCalled()
  })
})
