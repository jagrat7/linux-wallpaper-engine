import { Effect } from 'effect'
import { SettingsRpcs } from '../../../shared/rpc/settings'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { invalidationService } from '../../services/invalidation'
import { settingsService } from '../../services/settings'
import { supervisorService } from '../../services/supervisor/supervisor'
import { setAutostart } from '../../utils/autostart'
import { systemThemeService } from '../../services/system-theme/system-theme'

// Keys a backend reads when it starts, so the screens start again when one changes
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

  // Only restart the screens if backend-relevant settings changed
  const needsRestart = Object.keys(input).some((key) => BACKEND_KEYS.has(key))
  if (needsRestart) {
    await supervisorService.dispatch({ kind: 'restart' })
  } else if (input.imageRenderer !== undefined) {
    // Only the screens showing images change renderer; Wallpaper Engine screens are left alone
    await supervisorService.dispatch({ kind: 'restart', kinds: ['image'] })
  }
  // The catalog's renderers say which one draws, so the UI reads them again
  if (input.imageRenderer !== undefined) invalidationService.emit('wallpaper.getWallpapers')

  return updated
}

async function resetSettings(): Promise<AppSettings> {
  const current = await settingsService.loadSettings()
  await settingsService.resetSettings()

  // What the user dismissed survives a reset, and so do the local folders: they are the library
  const reset = await settingsService.saveSettings({
    dismissedScanReminder: current.dismissedScanReminder,
    dismissedUpdateVersion: current.dismissedUpdateVersion,
    localFolders: current.localFolders,
  })

  // Start the screens again with the default settings
  await supervisorService.dispatch({ kind: 'restart' })

  return reset
}

export const SettingsHandlers = SettingsRpcs.toLayer({
  'settings.systemTheme': () => Effect.promise(() => systemThemeService.getTheme()),
  'settings.get': () => Effect.promise(() => settingsService.loadSettings()),
  'settings.update': (input) => Effect.promise(() => updateSettings(input)),
  'settings.reset': () => Effect.promise(resetSettings),
  'settings.defaults': () => Effect.sync(() => settingsService.getDefaultSettings()),
})
