import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { BACKEND_NOT_INSTALLED_ERROR_MESSAGE } from '../../../shared/contracts/wallpaper'
import type { Placement, ScreenState, SupervisorResults } from '../supervisor/supervisor'

// --- Mocks ---------------------------------------------------------------

const { mockStore, mockPlaylistService, mockSupervisor, mockSettings, mockDisplays } = vi.hoisted(
  () => ({
    // The state manager reads the store on import, so it starts with no wallpapers
    mockStore: {
      get: vi.fn((key: string) =>
        key === 'activeWallpapers' || key === 'overrides' ? {} : undefined,
      ),
      set: vi.fn(),
    },
    mockPlaylistService: {
      resolveSteamLibraryPaths: vi.fn(),
      resolveWallpaperEngineAssetsDir: vi.fn(),
      getPlaylist: vi.fn(),
      stampLastApplied: vi.fn(),
    },
    // What each screen shows, and the commands the wallpaper service sends
    mockSupervisor: {
      current: new Map<string, ScreenState>(),
      dispatch: vi.fn(),
      screens(): ReadonlyMap<string, ScreenState> {
        return this.current
      },
    },
    mockSettings: { windowMode: false, windowGeometry: '800x600', fps: 60, volume: 100 },
    mockDisplays: { detectDisplays: vi.fn() },
  }),
)

vi.mock('../store', () => ({
  storeService: { activeWallpapers: mockStore, wallpaperOverrides: mockStore },
}))
vi.mock('../playlists/playlist', () => ({ playlistService: mockPlaylistService }))
vi.mock('../settings', () => ({
  settingsService: { loadSettings: vi.fn(async () => mockSettings), getSetting: vi.fn() },
}))
vi.mock('../display', () => ({ displayService: mockDisplays }))
vi.mock('../supervisor/supervisor', () => ({ supervisorService: mockSupervisor }))
vi.mock('../renderers/renderer', () => ({ debugLog: {}, WINDOW_SCREEN: 'default' }))
vi.mock('../invalidation', () => ({ invalidationService: { emit: vi.fn() } }))
vi.mock('../../utils/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/host')>()),
  // `du` for sizes, `file` for resolutions; empty output is fine for these tests
  hostExecFileAsync: vi.fn(async () => ({ stdout: '', stderr: '' })),
}))

// --- Fixture: a Steam library with one installed wallpaper -----------------

const library = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-library-'))
const wallpaperPath = path.join(library, 'steamapps/workshop/content/431960/111')
fs.mkdirSync(wallpaperPath, { recursive: true })
fs.writeFileSync(
  path.join(wallpaperPath, 'project.json'),
  JSON.stringify({ title: 'Forest Stream', type: 'scene', preview: 'preview.jpg' }),
)

afterAll(() => fs.rmSync(library, { recursive: true, force: true }))

import { wallpaperService } from './wallpaper'

// Every placement the supervisor was asked to show in this test
const placed: Placement[] = []

const shown = (screens: string[]): SupervisorResults['show'] => ({
  shown: screens,
  failed: [],
  pauseFailed: [],
})

beforeEach(async () => {
  vi.clearAllMocks()
  mockSettings.windowMode = false
  mockSupervisor.current = new Map()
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
  mockPlaylistService.resolveSteamLibraryPaths.mockResolvedValue([library])
  await wallpaperService.diagnose({ kind: 'invalidateCache' })
})

// --- Tests ---------------------------------------------------------------

describe('wallpaperService catalog', () => {
  it('shares one library scan between callers that arrive while it runs', async () => {
    const results = await Promise.all([
      wallpaperService.catalog(),
      wallpaperService.catalog(),
      wallpaperService.catalog(),
    ])

    expect(mockPlaylistService.resolveSteamLibraryPaths).toHaveBeenCalledOnce()
    expect(results[0].wallpapers.map((w) => w.title)).toEqual(['Forest Stream'])
    expect(results[2].wallpapers).toBe(results[0].wallpapers)
  })

  it('scans again after the cache is invalidated', async () => {
    await wallpaperService.catalog()
    await wallpaperService.diagnose({ kind: 'invalidateCache' })
    await wallpaperService.catalog()

    expect(mockPlaylistService.resolveSteamLibraryPaths).toHaveBeenCalledTimes(2)
  })
})

describe('wallpaperService.getActive', () => {
  it('returns what each screen shows, read from project.json without scanning the library', async () => {
    mockSupervisor.current = new Map([
      [
        'eDP-1',
        {
          item: { kind: 'wallpaper-engine', options: { backgroundId: wallpaperPath } },
          paused: true,
          live: true,
        },
      ],
    ])

    const active = await wallpaperService.getActive()

    expect(mockPlaylistService.resolveSteamLibraryPaths).not.toHaveBeenCalled()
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

  it('leaves out screens that kept their wallpaper without a backend once restore has run', async () => {
    const state = (backgroundId: string, live: boolean): ScreenState => ({
      item: { kind: 'wallpaper-engine', options: { backgroundId } },
      paused: false,
      live,
    })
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

    const result = await wallpaperService.apply({
      kind: 'wallpaper',
      options: { backgroundId: wallpaperPath },
    })

    expect(result).toEqual({ success: true, screens: ['eDP-1', 'HDMI-1'] })
    expect(mockSupervisor.dispatch).toHaveBeenCalledExactlyOnceWith({
      kind: 'show',
      placements: [
        {
          screens: ['eDP-1', 'HDMI-1'],
          item: {
            kind: 'wallpaper-engine',
            options: expect.objectContaining({ backgroundId: wallpaperPath, fps: 60 }),
          },
          paused: false,
        },
      ],
    })
    expect(mockStore.set).toHaveBeenCalledWith('appliedHistory', {
      [wallpaperPath]: expect.any(Number),
    })
  })

  it('puts it in the one window in window mode', async () => {
    mockSettings.windowMode = true

    await wallpaperService.apply({ kind: 'wallpaper', options: { backgroundId: wallpaperPath } })

    const [{ placements }] = mockSupervisor.dispatch.mock.lastCall ?? []
    expect(placements[0].screens).toEqual(['default'])
    expect(placements[0].item.options.windowed).toEqual({ x: 0, y: 0, width: 800, height: 600 })
  })

  it('passes a missing backend on as the message the UI looks for', async () => {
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
      options: { backgroundId: wallpaperPath, screen: 'eDP-1' },
    })

    expect(result).toEqual({ success: false, error: BACKEND_NOT_INSTALLED_ERROR_MESSAGE })
    expect(mockStore.set).not.toHaveBeenCalledWith('appliedHistory', expect.anything())
  })
})

describe('wallpaperService.apply playlist', () => {
  beforeEach(() => {
    mockPlaylistService.getPlaylist.mockResolvedValue({ name: 'Mix', items: ['/wp/2', '/wp/3'] })
  })

  it('shows the playlist playing, led by its first wallpaper, and stamps it', async () => {
    const result = await wallpaperService.apply({
      kind: 'playlist',
      name: 'Mix',
      screens: ['eDP-1'],
      stampLastApplied: true,
    })

    expect(result.success).toBe(true)
    expect(mockSupervisor.dispatch).toHaveBeenCalledOnce()
    expect(placed).toEqual([
      {
        screens: ['eDP-1'],
        item: {
          kind: 'wallpaper-engine',
          options: { backgroundId: '/wp/2', screen: 'eDP-1' },
          playlist: 'Mix',
        },
        paused: false,
      },
    ])
    expect(mockPlaylistService.stampLastApplied).toHaveBeenCalledWith('Mix')
  })

  it('writes the new order of a random playlist inside the queued command, before the backend starts', async () => {
    // Stamping shuffles a random playlist on disk, which the backend reads when it starts
    mockPlaylistService.stampLastApplied.mockImplementation(async () => {
      mockPlaylistService.getPlaylist.mockResolvedValue({ name: 'Mix', items: ['/wp/3', '/wp/2'] })
    })

    await wallpaperService.apply({
      kind: 'playlist',
      name: 'Mix',
      screens: ['eDP-1'],
      stampLastApplied: true,
    })

    expect(mockSupervisor.dispatch.mock.invocationCallOrder[0]).toBeLessThan(
      mockPlaylistService.stampLastApplied.mock.invocationCallOrder[0],
    )
    expect(placed[0].item.options.backgroundId).toBe('/wp/3')
  })

  it('records the playlist on the window screen in window mode, as its runner draws one window', async () => {
    mockSettings.windowMode = true

    await wallpaperService.apply({
      kind: 'playlist',
      name: 'Mix',
      screens: ['eDP-1', 'HDMI-1'],
      stampLastApplied: false,
    })

    expect(placed[0].screens).toEqual(['default'])
    expect(mockPlaylistService.stampLastApplied).not.toHaveBeenCalled()
  })

  it('reports a playlist that is gone without touching the screens', async () => {
    mockPlaylistService.getPlaylist.mockResolvedValue(null)

    const result = await wallpaperService.apply({
      kind: 'playlist',
      name: 'Gone',
      screens: ['eDP-1'],
      stampLastApplied: false,
    })

    expect(result).toEqual({ success: false, error: 'Playlist not found' })
    expect(mockSupervisor.dispatch).not.toHaveBeenCalled()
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
              item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1', fps: 30 } },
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
            options: expect.objectContaining({ backgroundId: '/wp/1', fps: 60, screen: 'eDP-1' }),
          },
        },
      ])
      return shown(['eDP-1'])
    })

    expect(await wallpaperService.apply({ kind: 'reapply' })).toEqual({ success: true })
  })

  it('leads a playlist with its first wallpaper as it is now, as its runner will start there', async () => {
    const mix = (backgroundId: string): ScreenState => ({
      item: { kind: 'wallpaper-engine', options: { backgroundId }, playlist: 'Mix' },
      paused: false,
      live: true,
    })
    mockSupervisor.current = new Map([['eDP-1', mix('/wp/removed')]])
    mockPlaylistService.getPlaylist.mockResolvedValue({ name: 'Mix', items: ['/wp/2', '/wp/3'] })

    await wallpaperService.apply({ kind: 'reapply' })

    expect(placed[0].item.options.backgroundId).toBe('/wp/2')
  })

  it('keeps the saved lead of a playlist that is gone, so its start fails and forgets it', async () => {
    mockSupervisor.current = new Map([
      [
        'eDP-1',
        {
          item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1' }, playlist: 'Gone' },
          paused: false,
          live: true,
        },
      ],
    ])
    mockPlaylistService.getPlaylist.mockResolvedValue(null)

    await wallpaperService.apply({ kind: 'reapply' })

    expect(placed[0].item.options.backgroundId).toBe('/wp/1')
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
