import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '../../../shared/contracts/app'
import type { Playlist } from '../../../shared/contracts/playlist'

const { mockPlaylistService, mockWallpaperService, mockSettingsService, mockDisplayService } =
  vi.hoisted(() => ({
    mockPlaylistService: {
      getPlaylists: vi.fn(),
      getPlaylist: vi.fn(),
      createPlaylist: vi.fn(),
      updatePlaylist: vi.fn(),
      deletePlaylist: vi.fn(),
      stampLastApplied: vi.fn(),
    },
    mockWallpaperService: {
      getActive: vi.fn(),
      stop: vi.fn(),
      apply: vi.fn(),
    },
    mockSettingsService: {
      loadSettings: vi.fn(),
      settingsToArgs: vi.fn(),
      getSetting: vi.fn(),
    },
    mockDisplayService: {
      detectDisplays: vi.fn(),
    },
  }))

vi.mock('../../services/playlists/playlist', () => ({
  playlistService: mockPlaylistService,
}))

vi.mock('../../services/wallpaper/wallpaper', () => ({
  wallpaperService: mockWallpaperService,
}))

vi.mock('../../services/settings', () => ({
  settingsService: mockSettingsService,
}))

vi.mock('../../services/display', () => ({
  displayService: mockDisplayService,
}))

import { inProcessCaller } from '../client'
import { PlaylistHandlers } from './playlist'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'

const call = inProcessCaller(PlaylistRpcs, PlaylistHandlers)

const makePlaylist = (overrides: Partial<Playlist> = {}): Playlist => ({
  name: 'Random Mix',
  items: ['/wallpapers/first', '/wallpapers/second', '/wallpapers/third'],
  settings: {
    delay: 1,
    timeunit: 'minutes',
    mode: 'timer',
    order: 'random',
    updateonpause: false,
    videosequence: false,
  },
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockPlaylistService.getPlaylist.mockResolvedValue(makePlaylist())
  mockPlaylistService.stampLastApplied.mockResolvedValue(undefined)
  mockWallpaperService.stop.mockResolvedValue({ success: true })
  mockWallpaperService.apply.mockResolvedValue({ success: true })
  mockSettingsService.loadSettings.mockResolvedValue({ ...DEFAULT_SETTINGS })
  mockSettingsService.settingsToArgs.mockReturnValue([])
  mockSettingsService.getSetting.mockReturnValue(false)
  mockDisplayService.detectDisplays.mockResolvedValue([
    { name: 'HDMI-1', primary: true },
    { name: 'DP-1', primary: false },
  ])
})

describe('playlist handlers', () => {
  describe('start', () => {
    it('starts the playlist on the selected screen', async () => {
      await call('playlist.start', { playlistName: 'Random Mix', screen: 'HDMI-1' })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        name: 'Random Mix',
        screens: ['HDMI-1'],
        stampLastApplied: true,
      })
    })

    it('starts a playlist on all detected screens when no screen is selected', async () => {
      await call('playlist.start', { playlistName: 'Random Mix' })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        name: 'Random Mix',
        screens: ['HDMI-1', 'DP-1'],
        stampLastApplied: true,
      })
      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1', 'DP-1'])
    })

    it('returns the process start error', async () => {
      mockWallpaperService.apply.mockResolvedValue({
        success: false,
        error: 'Backend missing',
      })

      const result = await call('playlist.start', { playlistName: 'Random Mix', screen: 'HDMI-1' })

      expect(result.success).toBe(false)
      expect(result.error).toBe('Backend missing')
    })
  })

  describe('stop', () => {
    it('stops only matching playlist screens', async () => {
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', playlist: 'Random Mix' },
        { screen: 'DP-1', playlist: 'Other Mix' },
      ])

      await call('playlist.stop', { playlistName: 'Random Mix' })

      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1'])
    })

    it('restarts remaining screens when stopping one screen', async () => {
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', playlist: 'Random Mix' },
        { screen: 'DP-1', playlist: 'Random Mix' },
      ])

      await call('playlist.stop', { playlistName: 'Random Mix', screen: 'HDMI-1' })

      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1', 'DP-1'])
      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        name: 'Random Mix',
        screens: ['DP-1'],
        stampLastApplied: false,
      })
    })
  })
})
