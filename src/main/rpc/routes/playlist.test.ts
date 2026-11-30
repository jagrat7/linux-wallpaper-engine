import { Effect, Fiber } from 'effect'
import { RpcTest } from 'effect/rpc'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import type { Playlist, Rotation } from '@wallpaperx/contracts/playlist'
import type { RotationCommand, RotationResult } from '../../services/rotation/rotation'

const {
  mockPlaylistService,
  mockWallpaperService,
  mockSettingsService,
  mockDisplayService,
  mockRotation,
  mockEmit,
} = vi.hoisted(() => ({
  mockEmit: vi.fn(),
  mockRotation: {
    current: new Map<string, Rotation>(),
    commands: [] as RotationCommand[],
    results: [] as RotationResult[],
  },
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

vi.mock('../../services/invalidation', () => ({ invalidationService: { emit: mockEmit } }))

vi.mock('../../services/rotation/rotation', async () => {
  const { Effect } = await import('effect')
  return {
    rotationService: {
      rotations: () => mockRotation.current,
      dispatch: (command: RotationCommand) =>
        Effect.sync(() => {
          mockRotation.commands.push(command)
          return mockRotation.results.shift() ?? { changed: [], failed: [] }
        }),
    },
  }
})

// A rotation of playlist `playlistId` on `screen`, showing steam:1
const rotating = (screen: string, playlistId: string, phase: Rotation['phase'] = 'waiting') =>
  [
    screen,
    {
      screen,
      playlistId,
      wallpaperId: 'steam:1',
      phase,
      dueAt: phase === 'waiting' ? 60_000 : null,
      remainingMs: phase === 'paused' ? 30_000 : null,
      position: 0,
      length: 3,
    },
  ] as const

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
  mockRotation.current = new Map()
  mockRotation.commands.length = 0
  mockRotation.results.length = 0
  mockWallpaperService.getActive.mockResolvedValue([])
  const saved = [makePlaylist(), makePlaylist({ id: 'other-id', name: 'Other Mix' })]
  mockPlaylistService.getPlaylist.mockImplementation(
    async (ref: { id: string }) => saved.find((playlist) => playlist.id === ref.id) ?? null,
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

    it('starts a playlist on all detected screens in one command, stopping nothing first', async () => {
      await call('playlist.start', { playlistId: 'mix-id' })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'playlist',
        id: 'mix-id',
        screens: ['HDMI-1', 'DP-1'],
        stampLastApplied: true,
      })
      expect(mockWallpaperService.stop).not.toHaveBeenCalled()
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
    it('stops only the screens the playlist rotates on, leaving the window alone', async () => {
      // Window mode is on and another playlist rotates in the window
      mockRotation.current = new Map([
        rotating('HDMI-1', 'mix-id'),
        rotating('default', 'other-id'),
      ])

      await call('playlist.stop', { playlistId: 'mix-id' })

      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1'], { exact: true })
    })

    it('stops one screen and leaves the playlist rotating on the others', async () => {
      mockRotation.current = new Map([rotating('HDMI-1', 'mix-id'), rotating('DP-1', 'mix-id')])

      await call('playlist.stop', { playlistId: 'mix-id', screen: 'HDMI-1' })

      expect(mockWallpaperService.stop).toHaveBeenCalledWith(['HDMI-1'], { exact: true })
      expect(mockWallpaperService.apply).not.toHaveBeenCalled()
    })
  })

  describe('step', () => {
    it('sends next to the rotation of one screen', async () => {
      mockRotation.results.push({ changed: ['HDMI-1'], failed: [] })

      expect(await call('playlist.step', { direction: 'next', screens: ['HDMI-1'] })).toEqual({
        success: true,
      })
      expect(mockRotation.commands).toEqual([{ kind: 'next', screens: ['HDMI-1'] }])
    })

    it('sends previous to every rotation when no screen is named, and reports a screen not rotating', async () => {
      mockRotation.results.push({
        changed: [],
        failed: [{ screen: 'DP-1', reason: 'not-rotating' }],
      })

      expect(await call('playlist.step', { direction: 'previous' })).toEqual({
        success: false,
        error: 'No playlist is playing there',
      })
      expect(mockRotation.commands).toEqual([{ kind: 'previous', screens: undefined }])
    })
  })

  describe('active', () => {
    it('names each rotating playlist by its id, with the item it shows, leaving out one that is gone', async () => {
      mockRotation.current = new Map([
        rotating('HDMI-1', 'mix-id', 'paused'),
        rotating('DP-1', 'deleted-id'),
      ])
      mockWallpaperService.getActive.mockResolvedValue([
        { screen: 'HDMI-1', title: 'Lake' },
        { screen: 'DP-1', title: 'River' },
      ])

      expect(await call('playlist.active')).toEqual([
        {
          id: 'mix-id',
          name: 'Random Mix',
          screen: 'HDMI-1',
          wallpaperId: 'steam:1',
          title: 'Lake',
          paused: true,
          dueAt: null,
          position: 0,
          length: 3,
        },
      ])
      expect(mockPlaylistService.getPlaylists).not.toHaveBeenCalled()
    })

    it('reads the names and the titles together', async () => {
      mockRotation.current = new Map([rotating('HDMI-1', 'mix-id')])
      const names = Promise.withResolvers<Playlist | null>()
      mockPlaylistService.getPlaylist.mockReturnValueOnce(names.promise)

      const active = call('playlist.active')
      await vi.waitFor(() => expect(mockWallpaperService.getActive).toHaveBeenCalled())
      names.resolve(makePlaylist())

      expect(await active).toHaveLength(1)
    })

    it('does not count a new playlist as playing because it took a deleted one’s name', async () => {
      // A screen still rotates the deleted Random Mix; a new playlist now has that name
      mockPlaylistService.getPlaylist.mockImplementation(async (ref: { id: string }) =>
        ref.id === 'new-id' ? makePlaylist({ id: 'new-id' }) : null,
      )
      mockRotation.current = new Map([rotating('HDMI-1', 'mix-id')])

      expect(await call('playlist.active')).toEqual([])
      expect(await call('playlist.stop', { playlistId: 'new-id' })).toEqual({ success: true })
      expect(mockWallpaperService.stop).not.toHaveBeenCalled()
    })
  })

  describe('delete', () => {
    it('deletes, then ends its rotations, which leave their screens on their wallpaper', async () => {
      mockPlaylistService.deletePlaylist.mockResolvedValue({ success: true })
      mockRotation.results.push({ changed: ['HDMI-1'], failed: [] })

      expect(await call('playlist.delete', { id: 'mix-id' })).toEqual({ success: true })
      expect(mockRotation.commands).toEqual([{ kind: 'reload', playlistId: 'mix-id' }])
      expect(mockWallpaperService.stop).not.toHaveBeenCalled()
      // The status bar and the page refresh at once
      expect(mockEmit).toHaveBeenCalledWith('wallpaper.applied')
    })

    it('still has its rotations reload it when the caller goes away mid-save', async () => {
      const saved = Promise.withResolvers<{ success: boolean }>()
      mockPlaylistService.deletePlaylist.mockReturnValue(saved.promise)

      await Effect.runPromise(
        Effect.gen(function* () {
          const client = yield* RpcTest.makeClient(PlaylistRpcs)
          const deleting = yield* Effect.forkChild(client['playlist.delete']({ id: 'mix-id' }))
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(mockPlaylistService.deletePlaylist).toHaveBeenCalled()),
          )
          // As when a window reload closes its RPC port
          const interrupting = yield* Effect.forkChild(Fiber.interrupt(deleting))
          yield* Effect.sleep(20)
          saved.resolve({ success: true })
          yield* Fiber.join(interrupting)
        }).pipe(Effect.scoped, Effect.provide(PlaylistHandlers)),
      )

      await vi.waitFor(() =>
        expect(mockRotation.commands).toEqual([{ kind: 'reload', playlistId: 'mix-id' }]),
      )
    })
  })

  describe('update', () => {
    const draft = {
      name: 'Renamed Mix',
      items: ['steam:1' as const],
      settings: makePlaylist().settings,
    }

    it('saves, then has its rotations reload it, restarting no screen itself', async () => {
      mockPlaylistService.updatePlaylist.mockResolvedValue({ success: true })
      mockRotation.current = new Map([rotating('HDMI-1', 'mix-id', 'paused')])

      expect(await call('playlist.update', { id: 'mix-id', playlist: draft })).toEqual({
        success: true,
      })

      expect(mockPlaylistService.updatePlaylist).toHaveBeenCalledWith('mix-id', draft)
      expect(mockRotation.commands).toEqual([{ kind: 'reload', playlistId: 'mix-id' }])
      expect(mockWallpaperService.stop).not.toHaveBeenCalled()
      expect(mockWallpaperService.apply).not.toHaveBeenCalled()
    })

    it('reloads nothing when the save is refused', async () => {
      mockPlaylistService.updatePlaylist.mockResolvedValue({ success: false, error: 'taken' })

      await call('playlist.update', { id: 'mix-id', playlist: draft })

      expect(mockRotation.commands).toEqual([])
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
