import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const { mockEmit, mockUnsubscribe, mockLibraryPaths } = vi.hoisted(() => ({
  mockEmit: vi.fn(),
  mockUnsubscribe: vi.fn(),
  mockLibraryPaths: vi.fn(),
}))

vi.mock('../../invalidation', () => ({ invalidationService: { emit: mockEmit } }))
vi.mock('../../workshop/workshop', () => ({
  workshopService: { unsubscribe: mockUnsubscribe },
}))
vi.mock('../../playlists/playlist', () => ({
  playlistService: { resolveSteamLibraryPaths: mockLibraryPaths },
}))
vi.mock('../../../utils/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/host')>()),
  // `du` for sizes; the fake library has no media for `file` or `ffprobe` to read
  hostExecFileAsync: vi.fn(async () => ({ stdout: '2048\t.', stderr: '' })),
}))

import { STEAM_ROOT_PATHS } from '../../../../shared/contracts/app'
import { SteamProvider } from './steam'
import { steamLibraryRoots } from './steam.utils'

// --- Fixture: fake Steam libraries on disk -------------------------------

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-steam-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

const WORKSHOP = 'steamapps/workshop/content/431960'
const PRESETS = 'steamapps/common/wallpaper_engine/assets/presets'

let rootCount = 0
/** A new, empty Steam library root. */
const newRoot = () => {
  const root = path.join(tmp, `root-${rootCount++}`)
  fs.mkdirSync(root, { recursive: true })
  return root
}

/** A wallpaper folder; with no project it has no project.json. */
const addWallpaper = (root: string, folder: string, id: string, project?: object) => {
  const dir = path.join(root, folder, id)
  fs.mkdirSync(dir, { recursive: true })
  if (project) fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project))
  return dir
}

/** A provider reading `libraryRoots`, and how often it looked for them. */
const providerFor = (...libraryRoots: string[]) => {
  const findRoots = vi.fn(async () => libraryRoots)
  return { provider: new SteamProvider(findRoots), findRoots }
}

beforeEach(() => vi.clearAllMocks())

// --- Tests ---------------------------------------------------------------

describe('SteamProvider.query', () => {
  it('reads Workshop downloads and presets, skipping folders without a project.json', async () => {
    const root = newRoot()
    const lake = addWallpaper(root, WORKSHOP, '3785631484', {
      title: 'Lake',
      author: 'Ana',
      type: 'Video',
      preview: 'preview.gif',
      contentrating: 'Mature',
      tags: ['Nature'],
    })
    addWallpaper(root, PRESETS, 'aurora', { title: 'Aurora' })
    addWallpaper(root, WORKSHOP, '999', undefined)

    const wallpapers = await providerFor(root).provider.query()

    expect(wallpapers).toEqual([
      {
        id: '3785631484',
        provider: 'steam',
        kind: 'wallpaper-engine',
        workshopId: '3785631484',
        title: 'Lake',
        author: 'Ana',
        ageRating: 'r',
        type: 'video',
        thumbnail: path.join(lake, 'preview.gif'),
        previewUrl: path.join(lake, 'preview.gif'),
        resolution: { width: 0, height: 0 },
        fileSize: 2048,
        dateAdded: fs.statSync(lake).mtimeMs,
        tags: ['Nature'],
        installed: true,
        path: lake,
      },
      expect.objectContaining({ id: 'aurora', title: 'Aurora', author: 'Unknown', type: 'scene' }),
    ])
    // A preset ships with Wallpaper Engine, so there is no Workshop item to unsubscribe from
    expect(wallpapers[1]).not.toHaveProperty('workshopId')
  })

  it('reads a wallpaper found in two libraries from the first', async () => {
    const first = newRoot()
    const second = newRoot()
    addWallpaper(first, WORKSHOP, '1', { title: 'First copy' })
    addWallpaper(second, WORKSHOP, '1', { title: 'Second copy' })

    const wallpapers = await providerFor(first, second).provider.query()

    expect(wallpapers.map((w) => w.title)).toEqual(['First copy'])
  })

  it('remembers its scan, and callers during a scan share it', async () => {
    const root = newRoot()
    addWallpaper(root, WORKSHOP, '1', { title: 'Lake' })
    const { provider, findRoots } = providerFor(root)

    const [first, during] = await Promise.all([provider.query(), provider.query()])
    const after = await provider.query()

    expect(findRoots).toHaveBeenCalledOnce()
    expect(during).toBe(first)
    expect(after).toBe(first)
  })

  it('scans again when asked for a fresh read', async () => {
    const root = newRoot()
    addWallpaper(root, WORKSHOP, '1', { title: 'Lake' })
    const { provider } = providerFor(root)
    await provider.query()

    addWallpaper(root, WORKSHOP, '2', { title: 'Meadow' })

    expect((await provider.query()).map((w) => w.title)).toEqual(['Lake'])
    const fresh = await provider.query({ fresh: true })
    expect(fresh.map((w) => w.title).toSorted()).toEqual(['Lake', 'Meadow'])
  })

  it('drops its scan and announces the library when a folder changes', async () => {
    const root = newRoot()
    addWallpaper(root, WORKSHOP, '1', { title: 'Lake' })
    const { provider, findRoots } = providerFor(root)
    await provider.query()

    addWallpaper(root, WORKSHOP, '2', { title: 'Meadow' })

    // Another test's provider may announce first, so wait for this one to rescan
    await vi.waitFor(
      async () => expect((await provider.query()).map((w) => w.title)).toContain('Meadow'),
      { timeout: 3000 },
    )
    expect(mockEmit).toHaveBeenCalledWith('wallpaper.getWallpapers')
    expect(findRoots).toHaveBeenCalledTimes(2)
  })
})

describe('SteamProvider.status', () => {
  it('is ready before the first scan, which has not looked yet', () => {
    expect(providerFor(newRoot()).provider.status()).toEqual({ state: 'ready' })
  })

  it('is unavailable when no library has a Wallpaper Engine folder', async () => {
    const { provider } = providerFor(newRoot())

    await provider.query()

    expect(provider.status()).toEqual({
      state: 'unavailable',
      message: 'No Steam library with Wallpaper Engine wallpapers was found',
    })
  })

  it('is ready when a library has one, even with no wallpapers in it', async () => {
    const root = newRoot()
    fs.mkdirSync(path.join(root, WORKSHOP), { recursive: true })
    const { provider } = providerFor(root)

    await provider.query()

    expect(provider.status()).toEqual({ state: 'ready' })
  })
})

describe('steamLibraryRoots', () => {
  it("reads the library lists of Snap installs too, not only Steam's usual roots", async () => {
    const home = newRoot()
    const snapRoot = path.join(home, 'snap/steam/common/.local/share/Steam')
    fs.mkdirSync(snapRoot, { recursive: true })
    mockLibraryPaths.mockImplementation(async (roots: string[]) => roots)
    vi.stubEnv('HOME', home)

    try {
      expect(await steamLibraryRoots()).toEqual([...STEAM_ROOT_PATHS, snapRoot])
      expect(mockLibraryPaths).toHaveBeenCalledWith([...STEAM_ROOT_PATHS, snapRoot])
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('SteamProvider.mutate remove', () => {
  it('refuses a preset that ships with Wallpaper Engine, without asking Steam', async () => {
    const root = newRoot()
    addWallpaper(root, PRESETS, 'aurora', { title: 'Aurora' })

    const result = await providerFor(root).provider.mutate({ kind: 'remove', id: 'aurora' })

    expect(mockUnsubscribe).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: false,
      error: 'Presets that ship with Wallpaper Engine cannot be removed',
    })
  })

  it('unsubscribes through the workshop service', async () => {
    mockUnsubscribe.mockResolvedValue(true)

    const result = await providerFor().provider.mutate({ kind: 'remove', id: '3785631484' })

    expect(mockUnsubscribe).toHaveBeenCalledWith('3785631484')
    expect(result).toEqual({ success: true })
  })

  it('says so when Steam could not unsubscribe', async () => {
    mockUnsubscribe.mockResolvedValue(false)

    const result = await providerFor().provider.mutate({ kind: 'remove', id: '3785631484' })

    expect(result).toEqual({
      success: false,
      error: 'Steam could not unsubscribe from this wallpaper',
    })
  })
})
