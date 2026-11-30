import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { DEFAULT_SETTINGS, type AppSettings } from '../../../shared/contracts/app'

// --- Mocks ---------------------------------------------------------------

const { mockSettingsService, mockWallpaperService, mockSetAutostart } = vi.hoisted(() => ({
  mockSettingsService: {
    loadSettings: vi.fn(),
    saveSettings: vi.fn(),
    resetSettings: vi.fn(),
    getDefaultSettings: vi.fn(),
  },
  mockWallpaperService: {
    apply: vi.fn(),
  },
  mockSetAutostart: vi.fn(),
}))

vi.mock('../../services/settings', () => ({
  settingsService: mockSettingsService,
}))

vi.mock('../../services/wallpaper/wallpaper', () => ({
  wallpaperService: mockWallpaperService,
}))

vi.mock('../../utils/autostart', () => ({
  setAutostart: (...args: unknown[]) => mockSetAutostart(...args),
}))

// Import router after mocks
import { SettingsHandlers } from './settings'
import { SettingsRpcs } from '../../../shared/rpc/settings'
import { inProcessCaller } from '../client'

// --- Helpers -------------------------------------------------------------

const call = inProcessCaller(SettingsRpcs, SettingsHandlers)

const makeSettings = (overrides: Partial<AppSettings> = {}): AppSettings => ({
  ...DEFAULT_SETTINGS,
  ...overrides,
})

// --- Tests ---------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks()
})

describe('settings handlers', () => {
  describe('get', () => {
    it('should return current settings', async () => {
      const settings = makeSettings({ fps: 144, theme: 'dark' })
      mockSettingsService.loadSettings.mockResolvedValue(settings)

      const result = await call('settings.get')

      expect(mockSettingsService.loadSettings).toHaveBeenCalled()
      expect(result).toEqual(settings)
    })
  })

  describe('update', () => {
    it('should save settings and return updated state', async () => {
      const updated = makeSettings({ fps: 120 })
      mockSettingsService.saveSettings.mockResolvedValue(updated)
      mockWallpaperService.apply.mockResolvedValue({ success: true })

      const result = await call('settings.update', { fps: 120 })

      expect(mockSettingsService.saveSettings).toHaveBeenCalledWith({ fps: 120 })
      expect(result).toEqual(updated)
    })

    describe('backend key reapply', () => {
      const BACKEND_KEYS = [
        'fps',
        'pauseOnFullscreen',
        'volume',
        'silent',
        'noAutomute',
        'audioProcessing',
        'defaultScaling',
        'disableMouse',
        'disableParallax',
        'disableParticles',
        'assetsDir',
      ] as const

      it.each(BACKEND_KEYS)('should reapply wallpapers when %s changes', async (key) => {
        mockSettingsService.saveSettings.mockResolvedValue(makeSettings())
        mockWallpaperService.apply.mockResolvedValue({ success: true })

        const input: Record<string, unknown> = {}
        // Set a valid value for each key type
        if (key === 'defaultScaling') {
          input[key] = 'stretch'
        } else if (key === 'assetsDir') {
          input[key] = '/custom/assets'
        } else if (typeof DEFAULT_SETTINGS[key] === 'boolean') {
          input[key] = !DEFAULT_SETTINGS[key]
        } else {
          input[key] = 90
        }

        await call('settings.update', input)

        expect(mockWallpaperService.apply).toHaveBeenCalledWith({ kind: 'reapply' })
      })

      const NON_BACKEND_KEYS = [
        'theme',
        'wallpaperGridDensity',
        'launchOnLogin',
        'enableSystemTray',
        'minimizeOnClose',
      ] as const

      it.each(NON_BACKEND_KEYS)('should NOT reapply wallpapers when %s changes', async (key) => {
        mockSettingsService.saveSettings.mockResolvedValue(makeSettings())

        const input: Record<string, unknown> = {}
        if (key === 'wallpaperGridDensity') {
          input[key] = 'compact'
        } else if (typeof DEFAULT_SETTINGS[key] === 'boolean') {
          input[key] = !DEFAULT_SETTINGS[key]
        } else {
          input[key] = 'dark'
        }

        await call('settings.update', input)

        expect(mockWallpaperService.apply).not.toHaveBeenCalled()
      })
    })

    describe('side effects', () => {
      it('should call setAutostart when launchOnLogin is updated', async () => {
        mockSettingsService.saveSettings.mockResolvedValue(makeSettings())

        await call('settings.update', { launchOnLogin: true })

        expect(mockSetAutostart).toHaveBeenCalledWith(true)
      })

      it('should NOT call setAutostart when launchOnLogin is not in input', async () => {
        mockSettingsService.saveSettings.mockResolvedValue(makeSettings())

        await call('settings.update', { fps: 90 })

        expect(mockSetAutostart).not.toHaveBeenCalled()
      })
    })
  })

  describe('reset', () => {
    it('should reset settings and reapply wallpapers', async () => {
      const current = makeSettings({
        dismissedScanReminder: true,
        dismissedUpdateVersion: '1.0.0',
        fps: 144,
      })
      const resetResult = makeSettings()
      mockSettingsService.loadSettings.mockResolvedValue(current)
      mockSettingsService.resetSettings.mockResolvedValue(resetResult)
      mockSettingsService.saveSettings.mockResolvedValue(resetResult)
      mockWallpaperService.apply.mockResolvedValue({ success: true })

      await call('settings.reset')

      expect(mockSettingsService.resetSettings).toHaveBeenCalled()
      expect(mockSettingsService.saveSettings).toHaveBeenCalledWith({
        dismissedScanReminder: true,
        dismissedUpdateVersion: '1.0.0',
      })
      expect(mockWallpaperService.apply).toHaveBeenCalledWith({ kind: 'reapply' })
    })
  })

  describe('defaults', () => {
    it('should return default settings', async () => {
      mockSettingsService.getDefaultSettings.mockReturnValue({ ...DEFAULT_SETTINGS })

      const result = await call('settings.defaults')
      expect(result).toEqual(DEFAULT_SETTINGS)
    })
  })
})
