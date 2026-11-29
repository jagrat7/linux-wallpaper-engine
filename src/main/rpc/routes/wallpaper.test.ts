import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import type { Wallpaper, WallpaperOverrides } from '../../../shared/contracts/wallpaper'

// --- Mocks ---------------------------------------------------------------

const { mockWallpaperService, mockHostCommandExists, mockCompatibilityInstance, mockProbe } =
  vi.hoisted(() => ({
    mockWallpaperService: {
      catalog: vi.fn(),
      getActive: vi.fn(),
      apply: vi.fn(),
      stop: vi.fn(),
      setPaused: vi.fn(),
      overrides: vi.fn(),
      diagnose: vi.fn(),
    },
    mockHostCommandExists: vi.fn(),
    mockCompatibilityInstance: {
      setCompatibility: vi.fn(),
      getCompatibilityMap: vi.fn(),
      scanAll: vi.fn(),
      getScanProgress: vi.fn(),
      getScanReport: vi.fn(),
      abortScan: vi.fn(),
    },
    mockProbe: vi.fn(),
  }))

vi.mock('../../services/wallpaper/wallpaper', () => ({
  wallpaperService: mockWallpaperService,
}))

vi.mock('../../utils/host', () => ({ hostCommandExists: mockHostCommandExists }))

vi.mock('../../services/compatibility', () => ({
  compatibilityService: mockCompatibilityInstance,
  CompatibilityService: {
    getInstance: () => mockCompatibilityInstance,
  },
}))

vi.mock('../../services/renderers/renderer', () => ({
  wallpaperEngineRenderer: { probe: mockProbe },
}))

// Import router after mocks
import { WallpaperHandlers } from './wallpaper'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { inProcessCaller } from '../client'

// --- Helpers -------------------------------------------------------------

const call = inProcessCaller(WallpaperRpcs, WallpaperHandlers)

const makeWallpaper = (overrides: Partial<Wallpaper> = {}): Wallpaper => ({
  id: '123',
  provider: 'steam',
  kind: 'wallpaper-engine',
  title: 'Test Wallpaper',
  author: 'Test Author',
  ageRating: 'g',
  type: 'scene',
  thumbnail: '/path/thumb.jpg',
  resolution: { width: 1920, height: 1080 },
  fileSize: 1024,
  dateAdded: Date.now(),
  tags: [],
  installed: true,
  path: '/path/to/wallpaper',
  ...overrides,
})

// --- Tests ---------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
})

describe('wallpaper handlers', () => {
  describe('checkBackend', () => {
    it('should return installed true when backend is installed', async () => {
      mockHostCommandExists.mockResolvedValue(true)
      const result = await call('wallpaper.checkBackend')
      expect(result).toEqual({ installed: true })
      expect(mockHostCommandExists).toHaveBeenCalledWith('linux-wallpaperengine')
      expect(mockWallpaperService.catalog).not.toHaveBeenCalled()
    })

    it('should return installed false when backend is missing', async () => {
      mockHostCommandExists.mockResolvedValue(false)
      const result = await call('wallpaper.checkBackend')
      expect(result).toEqual({ installed: false })
    })
  })

  describe('getWallpapers', () => {
    it('should call the service without search input', async () => {
      const wallpapers = [makeWallpaper()]
      mockWallpaperService.catalog.mockResolvedValue({ wallpapers })

      const result = await call('wallpaper.getWallpapers')

      expect(mockWallpaperService.catalog).toHaveBeenCalledWith()
      expect(result).toEqual({ wallpapers })
    })

    it('should return an empty list when there are no wallpapers', async () => {
      mockWallpaperService.catalog.mockResolvedValue({ wallpapers: [] })
      const result = await call('wallpaper.getWallpapers')
      expect(result).toEqual({ wallpapers: [] })
    })
  })

  describe('invalidateCache', () => {
    it('should call invalidateCache and return success', async () => {
      mockWallpaperService.diagnose.mockResolvedValue(undefined)
      const result = await call('wallpaper.invalidateCache')
      expect(mockWallpaperService.diagnose).toHaveBeenCalledWith({ kind: 'invalidateCache' })
      expect(result).toEqual({ success: true })
    })
  })

  describe('getOverrides', () => {
    it('should return overrides for the given wallpaper id', async () => {
      const overrides: WallpaperOverrides = { volume: 50, scaling: 'fill' }
      mockWallpaperService.overrides.mockResolvedValue(overrides)

      const result = await call('wallpaper.getOverrides', { id: 'steam:123' })

      expect(mockWallpaperService.overrides).toHaveBeenCalledWith({
        op: 'get',
        wallpaperId: 'steam:123',
      })
      expect(result).toEqual(overrides)
    })
  })

  describe('setWallpaper', () => {
    it('passes the input to the wallpaper service, which fills the rest from settings', async () => {
      mockWallpaperService.apply.mockResolvedValue({ success: true, screens: ['HDMI-1'] })

      await call('wallpaper.setWallpaper', { backgroundId: '12345', fps: 144 })

      expect(mockWallpaperService.apply).toHaveBeenCalledWith({
        kind: 'wallpaper',
        options: { backgroundId: '12345', fps: 144 },
      })
    })

    it('returns a failed apply', async () => {
      mockWallpaperService.apply.mockResolvedValue({ success: false, error: 'spawn failed' })

      await expect(call('wallpaper.setWallpaper', { backgroundId: '1' })).resolves.toEqual({
        success: false,
        error: 'spawn failed',
      })
    })
  })

  describe('stopWalpaper', () => {
    it('should stop a specific screen', async () => {
      mockWallpaperService.stop.mockResolvedValue({ success: true, screens: ['HDMI-1'] })
      const result = await call('wallpaper.stopWalpaper', { screen: 'HDMI-1' })
      expect(mockWallpaperService.stop).toHaveBeenCalledWith('HDMI-1')
      expect(result).toEqual({ success: true, screens: ['HDMI-1'] })
    })

    it('should stop all when no screen given', async () => {
      mockWallpaperService.stop.mockResolvedValue({ success: true })
      const result = await call('wallpaper.stopWalpaper', {})
      expect(mockWallpaperService.stop).toHaveBeenCalledWith(undefined)
      expect(result).toEqual({ success: true })
    })
  })

  describe('pause', () => {
    it('should pass the screen list through', async () => {
      mockWallpaperService.setPaused.mockResolvedValue({
        success: true,
        screens: ['eDP-1', 'HDMI-1'],
      })
      const result = await call('wallpaper.pause', { screen: ['eDP-1', 'HDMI-1'] })
      expect(mockWallpaperService.setPaused).toHaveBeenCalledWith(true, ['eDP-1', 'HDMI-1'])
      expect(result).toEqual({ success: true, screens: ['eDP-1', 'HDMI-1'] })
    })
  })

  describe('resume', () => {
    it('should resume all screens when no input given', async () => {
      mockWallpaperService.setPaused.mockResolvedValue({ success: true, screens: ['eDP-1'] })
      const result = await call('wallpaper.resume', {})
      expect(mockWallpaperService.setPaused).toHaveBeenCalledWith(false, undefined)
      expect(result).toEqual({ success: true, screens: ['eDP-1'] })
    })
  })

  describe('random', () => {
    it('should pass the screen through', async () => {
      mockWallpaperService.apply.mockResolvedValue({
        success: true,
        screens: ['HDMI-1'],
        wallpaperTitle: 'Ocean',
      })
      const result = await call('wallpaper.random', { screen: 'HDMI-1' })
      expect(mockWallpaperService.apply).toHaveBeenCalledWith({ kind: 'random', screen: 'HDMI-1' })
      expect(result).toEqual({ success: true, screens: ['HDMI-1'], wallpaperTitle: 'Ocean' })
    })
  })

  describe('getActiveWallpaper', () => {
    it('should return active wallpapers without waiting on a library scan', async () => {
      const active = [{ screen: 'eDP-1', wallpaper: '123', title: 'Cool', thumbnail: '/t.jpg' }]
      mockWallpaperService.getActive.mockResolvedValue(active)

      const result = await call('wallpaper.getActiveWallpaper')
      expect(result).toEqual(active)
      expect(mockWallpaperService.catalog).not.toHaveBeenCalled()
    })
  })

  describe('saveOverrides', () => {
    it('should save overrides and return success', async () => {
      mockWallpaperService.overrides.mockResolvedValue(undefined)

      const overrides: WallpaperOverrides = { volume: 75, scaling: 'fit' }
      const result = await call('wallpaper.saveOverrides', { id: 'steam:1', overrides })

      expect(mockWallpaperService.overrides).toHaveBeenCalledWith({
        op: 'save',
        wallpaperId: 'steam:1',
        overrides,
      })
      expect(result).toEqual({ success: true })
    })
  })

  describe('resetOverrides', () => {
    it('should reset overrides and return success', async () => {
      mockWallpaperService.overrides.mockResolvedValue(undefined)
      const result = await call('wallpaper.resetOverrides', { id: 'steam:1' })
      expect(mockWallpaperService.overrides).toHaveBeenCalledWith({
        op: 'reset',
        wallpaperId: 'steam:1',
      })
      expect(result).toEqual({ success: true })
    })
  })

  describe('setCompatibility', () => {
    it('should set compatibility status', async () => {
      mockCompatibilityInstance.setCompatibility.mockResolvedValue(undefined)
      const result = await call('wallpaper.setCompatibility', { id: 'steam:1', status: 'broken' })
      expect(mockCompatibilityInstance.setCompatibility).toHaveBeenCalledWith('steam:1', 'broken')
      expect(result).toEqual({ success: true })
    })

    it('refuses an id that names no provider', async () => {
      await expect(
        // @ts-expect-error a folder path where the id belongs, as the UI sent before ids
        call('wallpaper.setCompatibility', { id: '/wp/1', status: 'broken' }),
      ).rejects.toThrow()
      expect(mockCompatibilityInstance.setCompatibility).not.toHaveBeenCalled()
    })
  })

  describe('getCompatibilityMap', () => {
    it('should return the compatibility map', async () => {
      const map = { 'steam:1': 'perfect', 'steam:2': 'broken' }
      mockCompatibilityInstance.getCompatibilityMap.mockResolvedValue(map)

      const result = await call('wallpaper.getCompatibilityMap')
      expect(result).toEqual(map)
    })
  })

  describe('scanAll', () => {
    it('should fetch wallpapers then delegate to compatibility scan with the renderer probe', async () => {
      const wallpapers = [makeWallpaper(), makeWallpaper({ id: '456' })]
      mockWallpaperService.catalog.mockResolvedValue({ wallpapers })
      mockCompatibilityInstance.scanAll.mockResolvedValue({ total: 2, scanned: 2 })
      const probeResult = { status: 'perfect', errors: [] }
      mockProbe.mockResolvedValue(probeResult)

      const result = await call('wallpaper.scanAll')

      // Probes only what is on disk now, not a library saved before files went
      expect(mockWallpaperService.catalog).toHaveBeenCalledWith({ settled: true })
      expect(mockCompatibilityInstance.scanAll).toHaveBeenCalledWith(
        wallpapers,
        expect.any(Function),
      )
      expect(result).toEqual({ total: 2, scanned: 2 })

      const probe = mockCompatibilityInstance.scanAll.mock.calls[0][1]
      await expect(probe('/wp/456')).resolves.toBe(probeResult)
      expect(mockProbe).toHaveBeenCalledExactlyOnceWith('/wp/456')
    })
  })

  describe('getScanProgress', () => {
    it('should return scan progress', async () => {
      const progress = { running: true, current: '/wp/1', total: 10, scanned: 3, aborted: false }
      mockCompatibilityInstance.getScanProgress.mockReturnValue(progress)

      const result = await call('wallpaper.getScanProgress')
      expect(result).toEqual(progress)
    })
  })

  describe('getScanReport', () => {
    it('reads the library while the results are still being read', async () => {
      const results = Promise.withResolvers<[]>()
      mockCompatibilityInstance.getScanReport.mockReturnValue(results.promise)
      mockWallpaperService.catalog.mockResolvedValue({ wallpapers: [] })

      const report = call('wallpaper.getScanReport')
      await vi.waitFor(() => expect(mockWallpaperService.catalog).toHaveBeenCalled())
      results.resolve([])

      expect(await report).toEqual([])
    })

    it('should join scan report with wallpaper titles', async () => {
      const report = [
        { wallpaperId: 'steam:1', status: 'perfect', source: 'scan', errors: [], testedAt: 100 },
        {
          wallpaperId: 'steam:2',
          status: 'broken',
          source: 'scan',
          errors: ['segfault'],
          testedAt: 200,
        },
      ]
      const wallpapers = [
        makeWallpaper({ id: '1', title: 'Forest' }),
        makeWallpaper({ id: '2', title: 'Ocean' }),
      ]
      mockCompatibilityInstance.getScanReport.mockResolvedValue(report)
      mockWallpaperService.catalog.mockResolvedValue({ wallpapers })

      const result = await call('wallpaper.getScanReport')

      expect(result[0].title).toBe('Forest')
      expect(result[1].title).toBe('Ocean')
    })

    it("falls back to the provider's id when the wallpaper is not on disk", async () => {
      const report = [
        {
          wallpaperId: 'steam:3785631484',
          status: 'unknown',
          source: 'manual',
          errors: [],
          testedAt: 0,
        },
      ]
      mockCompatibilityInstance.getScanReport.mockResolvedValue(report)
      mockWallpaperService.catalog.mockResolvedValue({ wallpapers: [] })

      const result = await call('wallpaper.getScanReport')

      expect(result[0].title).toBe('3785631484')
    })
  })

  describe('abortScan', () => {
    it('should abort and return success', async () => {
      const result = await call('wallpaper.abortScan')
      expect(mockCompatibilityInstance.abortScan).toHaveBeenCalled()
      expect(result).toEqual({ success: true })
    })
  })

  describe('getDebugLogs', () => {
    it('should return debug logs for a screen', async () => {
      const logs = { command: 'linux-wallpaperengine --screen eDP-1', logs: ['frame 1', 'frame 2'] }
      mockWallpaperService.diagnose.mockResolvedValue(logs)

      const result = await call('wallpaper.getDebugLogs', { screen: 'eDP-1' })
      expect(mockWallpaperService.diagnose).toHaveBeenCalledWith({
        kind: 'getLogs',
        screen: 'eDP-1',
      })
      expect(result).toEqual(logs)
    })
  })

  describe('clearDebugLogs', () => {
    it('should clear logs and return success', async () => {
      mockWallpaperService.diagnose.mockResolvedValue(undefined)
      const result = await call('wallpaper.clearDebugLogs', { screen: 'eDP-1' })
      expect(mockWallpaperService.diagnose).toHaveBeenCalledWith({
        kind: 'clearLogs',
        screen: 'eDP-1',
      })
      expect(result).toEqual({ success: true })
    })
  })
})
