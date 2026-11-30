import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import { storeService } from './store'

export type { AppSettings }

export const settingsService = {
  async loadSettings(): Promise<AppSettings> {
    return storeService.settings.store
  },

  async saveSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
    storeService.settings.store = { ...storeService.settings.store, ...settings }
    return storeService.settings.store
  },

  async resetSettings(): Promise<AppSettings> {
    storeService.settings.clear()
    return storeService.settings.store
  },

  getDefaultSettings(): AppSettings {
    return { ...DEFAULT_SETTINGS }
  },

  getSetting<K extends keyof AppSettings>(key: K): AppSettings[K] {
    return storeService.settings.get(key)
  },

  setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    storeService.settings.set(key, value)
  },

  settingsToArgs(settings: AppSettings): string[] {
    const args: string[] = []

    // FPS
    if (settings.fps && settings.fps !== 60) {
      args.push('--fps', settings.fps.toString())
    }

    // Fullscreen pause (inverted - flag means DON'T pause)
    if (!settings.pauseOnFullscreen) {
      args.push('--no-fullscreen-pause')
    }

    // Audio
    if (settings.silent) {
      args.push('--silent')
    } else if (settings.volume !== 100) {
      args.push('--volume', settings.volume.toString())
    }

    if (settings.noAutomute) {
      args.push('--noautomute')
    }

    if (!settings.audioProcessing) {
      args.push('--no-audio-processing')
    }

    // Display
    if (settings.defaultScaling && settings.defaultScaling !== 'default') {
      args.push('--scaling', settings.defaultScaling)
    }

    if (settings.disableMouse) {
      args.push('--disable-mouse')
    }

    if (settings.disableParallax) {
      args.push('--disable-parallax')
    }

    if (settings.disableParticles) {
      args.push('--disable-particles')
    }

    // Paths
    if (settings.assetsDir) {
      args.push('--assets-dir', settings.assetsDir)
    }

    return args
  },
}
