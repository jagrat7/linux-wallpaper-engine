import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '../../../shared/contracts/app'
import { DEFAULT_PLAYLIST_SETTINGS } from '../../../shared/contracts/playlist'

const { mockSettingsService, mockHost, steamConfig } = vi.hoisted(() => ({
  mockSettingsService: {
    loadSettings: vi.fn(),
    settingsToArgs: vi.fn(),
    getSetting: vi.fn(),
  },
  mockHost: {
    hostCommandExists: vi.fn(),
  },
  steamConfig: { path: '' },
}))

vi.mock('../settings', () => ({ settingsService: mockSettingsService }))
vi.mock('../../utils/host', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/host')>()),
  ...mockHost,
}))
// Steam's config in a temporary folder, not the user's
vi.mock('./playlist.utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./playlist.utils')>()),
  ensureSteamConfigPath: async () => steamConfig.path,
}))

import { appMigrations, databaseService } from '../database/database'
import { playlistService } from './playlist'
import { startPlaylistProcess } from './playlist-runner'

const exec = (statement: string) =>
  databaseService.run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql.unsafe(statement)
    }),
  )

const service = {
  getPlaylist: playlistService.getPlaylist.bind(playlistService),
  resolveWallpaperEngineAssetsDir: vi.fn(async () => '/assets'),
}

// What the user had in Steam's config before: their own playlist, and an older
// copy of Evenings with a field only Wallpaper Engine knows
const before = {
  steamuser: {
    general: {
      playlists: [
        { name: 'Theirs', items: ['/old/1'], settings: { delay: 5 } },
        {
          name: 'Evenings',
          items: ['/old/2'],
          settings: { delay: 1, order: 'sequential', transition: true },
        },
      ],
    },
    wallpaperconfig: { selectedwallpapers: {} },
  },
}

const readSteamConfig = () => JSON.parse(fs.readFileSync(steamConfig.path, 'utf-8'))

let tmpDir: string
let evenings: string

beforeEach(async () => {
  vi.clearAllMocks()
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-runner-'))
  steamConfig.path = path.join(tmpDir, 'config.json')
  fs.writeFileSync(steamConfig.path, JSON.stringify(before, null, 2))
  await databaseService.open({ filename: ':memory:', migrations: appMigrations(tmpDir) })
  // Two installed wallpapers and one whose files are gone
  await exec(`INSERT INTO wallpapers (id, provider, provider_item_id, kind, path, on_disk) VALUES
    ('steam:1', 'steam', '1', 'wallpaper-engine', '/library/1', 1),
    ('steam:2', 'steam', '2', 'wallpaper-engine', '/library/2', 1),
    ('steam:3', 'steam', '3', 'wallpaper-engine', '/library/3', 0)`)
  const created = await playlistService.createPlaylist({
    name: 'Evenings',
    items: ['steam:2', 'steam:3', 'steam:1'],
    settings: { ...DEFAULT_PLAYLIST_SETTINGS, delay: 30, overrides: { volume: 20 } },
  })
  evenings = created.id ?? ''
  mockSettingsService.loadSettings.mockResolvedValue({ ...DEFAULT_SETTINGS })
  mockSettingsService.settingsToArgs.mockReturnValue([])
  mockHost.hostCommandExists.mockResolvedValue(true)
})

afterEach(async () => {
  await databaseService.close()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('startPlaylistProcess', () => {
  it('writes the playlist from the database into Steam’s config, then launches the backend on it', async () => {
    const launch = vi.fn(async () => {
      // The backend reads the playlist when it starts, so it is there by then
      expect(readSteamConfig().steamuser.general.playlists[1].items).toEqual([
        '/library/2',
        '/library/1',
      ])
    })

    const result = await startPlaylistProcess(service, evenings, ['HDMI-1'], launch)

    expect(result).toEqual({ success: true })
    expect(launch).toHaveBeenCalledWith(
      ['HDMI-1'],
      ['--screen-root', 'HDMI-1', '--playlist', 'Evenings', '--assets-dir', '/assets'],
      expect.objectContaining({ backgroundId: '/library/2', screen: 'HDMI-1' }),
      'steam:2',
    )
    expect(mockSettingsService.settingsToArgs).toHaveBeenCalledWith(
      expect.objectContaining({ volume: 20 }),
    )
    expect(readSteamConfig()).toEqual({
      steamuser: {
        ...before.steamuser,
        general: {
          playlists: [
            before.steamuser.general.playlists[0],
            {
              name: 'Evenings',
              // The wallpaper whose files are gone is left out; the backend cannot play it
              items: ['/library/2', '/library/1'],
              settings: {
                delay: 30,
                timeunit: DEFAULT_PLAYLIST_SETTINGS.timeunit,
                mode: 'timer',
                order: 'sequential',
                updateonpause: false,
                videosequence: false,
                transition: true,
              },
            },
          ],
        },
      },
    })
    expect(fs.existsSync(`${steamConfig.path}.backup`)).toBe(true)
  })

  it('starts a random playlist on the order the start saved', async () => {
    const random = await playlistService.createPlaylist({
      name: 'Random',
      items: ['steam:1', 'steam:2'],
      settings: { ...DEFAULT_PLAYLIST_SETTINGS, order: 'random' },
    })
    await playlistService.stampLastApplied(random.id ?? '')
    const saved = (await playlistService.getPlaylist({ id: random.id ?? '' }))?.items ?? []
    const launch = vi.fn(async () => {})

    await startPlaylistProcess(service, random.id ?? '', ['HDMI-1'], launch)

    const folders = saved.map((id) => `/library/${id.slice('steam:'.length)}`)
    expect(readSteamConfig().steamuser.general.playlists[2].items).toEqual(folders)
    expect(launch).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ backgroundId: folders[0] }),
      saved[0],
    )
  })

  it('adds a playlist Steam’s config does not have, and leaves the file alone when it already matches', async () => {
    await playlistService.updatePlaylist(evenings, {
      name: 'Renamed',
      items: ['steam:1'],
      settings: DEFAULT_PLAYLIST_SETTINGS,
    })
    await startPlaylistProcess(
      service,
      evenings,
      ['HDMI-1'],
      vi.fn(async () => {}),
    )
    const written = fs.readFileSync(steamConfig.path, 'utf-8')
    fs.rmSync(`${steamConfig.path}.backup`)

    await startPlaylistProcess(
      service,
      evenings,
      ['HDMI-1'],
      vi.fn(async () => {}),
    )

    const playlists = readSteamConfig().steamuser.general.playlists
    expect(playlists.map((playlist: { name: string }) => playlist.name)).toEqual([
      'Theirs',
      'Evenings',
      'Renamed',
    ])
    expect(playlists[1]).toEqual(before.steamuser.general.playlists[1])
    expect(fs.readFileSync(steamConfig.path, 'utf-8')).toBe(written)
    expect(fs.existsSync(`${steamConfig.path}.backup`)).toBe(false)
  })

  it('starts past an entry in Steam’s config that is not a playlist, leaving it there', async () => {
    const odd = {
      steamuser: { general: { playlists: [null, 'text', ...before.steamuser.general.playlists] } },
    }
    fs.writeFileSync(steamConfig.path, JSON.stringify(odd))

    const result = await startPlaylistProcess(
      service,
      evenings,
      ['HDMI-1'],
      vi.fn(async () => {}),
    )

    expect(result).toEqual({ success: true })
    const playlists = readSteamConfig().steamuser.general.playlists
    expect(playlists.slice(0, 3)).toEqual([null, 'text', before.steamuser.general.playlists[0]])
    expect(playlists[3].items).toEqual(['/library/2', '/library/1'])
  })

  it('does not launch or write when the backend is missing', async () => {
    mockHost.hostCommandExists.mockResolvedValue(false)
    const launch = vi.fn()

    const result = await startPlaylistProcess(service, evenings, ['HDMI-1'], launch)

    expect(result.success).toBe(false)
    expect(launch).not.toHaveBeenCalled()
    expect(readSteamConfig()).toEqual(before)
  })

  it('does not launch a playlist with nothing installed', async () => {
    await exec('UPDATE wallpapers SET on_disk = 0')
    const launch = vi.fn()

    const result = await startPlaylistProcess(service, evenings, ['HDMI-1'], launch)

    expect(result).toEqual({
      success: false,
      error: 'None of the playlist’s wallpapers are installed',
    })
    expect(launch).not.toHaveBeenCalled()
    expect(readSteamConfig()).toEqual(before)
  })

  it('reports a playlist that is gone', async () => {
    expect(await startPlaylistProcess(service, 'gone-id', ['HDMI-1'], vi.fn())).toEqual({
      success: false,
      error: 'Playlist not found',
    })
  })
})
