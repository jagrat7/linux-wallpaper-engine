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
  id: 'mix-id',
  name: 'Random Mix',
  items: ['steam:1', 'steam:2', 'steam:3'],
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
  const saved = [makePlaylist(), makePlaylist({ id: 'other-id', name: 'Other Mix' })]
  mockPlaylistService.getPlaylist.mockImplementation(
    async (ref: { id?: string; name?: string }) =>
      saved.find((playlist) => playlist.id === ref.id || playlist.name === ref.name) ?? null,
  )
  mockPlaylistService.stampLastApplied.mockResolvedValue(undefined)
  mockPlaylistService.getPlaylists.mockResolvedValue(saved)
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
      await call('playlist.start', { playlistId: 'mix-id', screen: 'HDMI-1' })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        id: 'mix-id',
        screens: ['HDMI-1'],
        stampLastApplied: true,
      })
    })

    it('starts a playlist on all detected screens when no screen is selected', async () => {
      await call('playlist.start', { playlistId: 'mix-id' })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        id: 'mix-id',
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

      const result = await call('playlist.start', {
        playlistId: 'mix-id',
        screen: 'HDMI-1',
      })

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

      await call('playlist.stop', { playlistId: 'mix-id' })

      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1'])
    })

    it('restarts remaining screens when stopping one screen', async () => {
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', playlist: 'Random Mix' },
        { screen: 'DP-1', playlist: 'Random Mix' },
      ])

      await call('playlist.stop', { playlistId: 'mix-id', screen: 'HDMI-1' })

      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1', 'DP-1'])
      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        id: 'mix-id',
        screens: ['DP-1'],
        stampLastApplied: false,
      })
    })
  })

  describe('active', () => {
    it('names each playing playlist by its id, reading only those, leaving out one that is gone', async () => {
      mockPlaylistService.getPlaylist.mockImplementation(async (ref: { name?: string }) =>
        ref.name === 'Random Mix' ? makePlaylist() : null,
      )
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', playlist: 'Random Mix' },
        { screen: 'DP-1', playlist: 'Deleted Mix' },
        { screen: 'eDP-1' },
      ])

      expect(await call('playlist.active')).toEqual([
        { id: 'mix-id', name: 'Random Mix', screen: 'HDMI-1' },
      ])
      expect(mockPlaylistService.getPlaylists).not.toHaveBeenCalled()
    })
  })

  describe('update', () => {
    const draft = {
      name: 'Renamed Mix',
      items: ['steam:1' as const],
      settings: makePlaylist().settings,
    }

    it('starts a renamed playlist again on the screens playing it, under its new name', async () => {
      mockPlaylistService.updatePlaylist.mockResolvedValue({ success: true })
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', playlist: 'Random Mix' },
        { screen: 'DP-1', playlist: 'Other Mix' },
      ])

      expect(await call('playlist.update', { id: 'mix-id', playlist: draft })).toEqual({
        success: true,
      })

      expect(mockPlaylistService.updatePlaylist).toHaveBeenCalledWith('mix-id', draft)
      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1'])
      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        id: 'mix-id',
        screens: ['HDMI-1'],
        stampLastApplied: false,
        paused: false,
      })
    })

    it('keeps a renamed playlist paused when it was', async () => {
      mockPlaylistService.updatePlaylist.mockResolvedValue({ success: true })
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', playlist: 'Random Mix', paused: true },
      ])

      await call('playlist.update', { id: 'mix-id', playlist: draft })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'playlist', id: 'mix-id', paused: true }),
      )
    })

    it('leaves the screens alone when the name stays', async () => {
      mockPlaylistService.updatePlaylist.mockResolvedValue({ success: true })

      await call('playlist.update', {
        id: 'mix-id',
        playlist: { ...draft, name: 'Random Mix' },
      })

      expect(mockWallpaperService.stop).not.toHaveBeenCalled()
      expect(mockWallpaperService.apply).not.toHaveBeenCalled()
    })

    it('saves an interval under a minute, as the editor offers seconds', async () => {
      mockPlaylistService.updatePlaylist.mockResolvedValue({ success: true })
      const settings = { ...draft.settings, delay: 0.5, timeunit: 'seconds' as const }

      await call('playlist.update', {
        id: 'mix-id',
        playlist: { ...draft, name: 'Random Mix', settings },
      })

      expect(mockPlaylistService.updatePlaylist).toHaveBeenCalledWith(
        'mix-id',
        expect.objectContaining({ settings }),
      )
    })

    it('refuses an item that is not a wallpaper id', async () => {
      await expect(
        call(
          'playlist.update',
          JSON.parse(
            JSON.stringify({
              id: 'mix-id',
              playlist: { ...draft, items: ['/home/user/wallpaper'] },
            }),
          ),
        ),
      ).rejects.toThrow()
      expect(mockPlaylistService.updatePlaylist).not.toHaveBeenCalled()
    })
  })
})
