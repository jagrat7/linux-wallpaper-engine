import { Effect } from 'effect'
import { SettingsRpcs } from '../../../shared/rpc/settings'
import type { AppSettings } from '../../../shared/contracts/app'
import { settingsService } from '../../services/settings'
import { wallpaperService } from '../../services/wallpaper/wallpaper'
import { setAutostart } from '../../utils/autostart'
import { systemThemeService } from '../../services/system-theme/system-theme'

// Keys that affect the wallpaper backend process and require reapply
const BACKEND_KEYS = new Set([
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
  'windowMode',
  'windowGeometry',
])

async function updateSettings(input: Partial<AppSettings>): Promise<AppSettings> {
  const updated = await settingsService.saveSettings(input)

  // Write / delete autostart file on update
  if (input.launchOnLogin !== undefined) {
    setAutostart(input.launchOnLogin)
  }

  // Only reapply wallpapers if backend-relevant settings changed
  const needsReapply = Object.keys(input).some((key) => BACKEND_KEYS.has(key))
  if (needsReapply) {
    await wallpaperService.apply({ kind: 'reapply' })
  }

  return updated
}

async function resetSettings(): Promise<AppSettings> {
  const current = await settingsService.loadSettings()
  const reset = await settingsService.resetSettings()

  await settingsService.saveSettings({
    dismissedScanReminder: current.dismissedScanReminder,
    dismissedUpdateVersion: current.dismissedUpdateVersion,
  })

  // Reapply active wallpapers with default settings
  await wallpaperService.apply({ kind: 'reapply' })

  return reset
}

export const SettingsHandlers = SettingsRpcs.toLayer({
  'settings.systemTheme': () => Effect.promise(() => systemThemeService.getTheme()),
  'settings.get': () => Effect.promise(() => settingsService.loadSettings()),
  'settings.update': (input) => Effect.promise(() => updateSettings(input)),
  'settings.reset': () => Effect.promise(resetSettings),
  'settings.defaults': () => Effect.sync(() => settingsService.getDefaultSettings()),
})
