import { Effect } from 'effect'
import { SettingsRpcs } from '../../../shared/rpc/settings'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { InvalidationService } from '../../services/invalidation'
import { SettingsService } from '../../services/settings'
import { SupervisorService } from '../../services/supervisor/supervisor'
import { setAutostart } from '../../utils/autostart'
import { SystemThemeService } from '../../services/system-theme/system-theme'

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

export const SettingsHandlers = SettingsRpcs.toLayer(
  Effect.gen(function* () {
    const invalidation = yield* InvalidationService
    const settings = yield* SettingsService
    const supervisor = yield* SupervisorService
    const systemTheme = yield* SystemThemeService
    const run = Effect.runPromise

    async function updateSettings(input: Partial<AppSettings>): Promise<AppSettings> {
      const updated = await run(settings.saveSettings(input))

      // Write / delete autostart file on update
      if (input.launchOnLogin !== undefined) {
        await run(setAutostart(input.launchOnLogin))
      }

      // Only restart the screens if backend-relevant settings changed
      const needsRestart = Object.keys(input).some((key) => BACKEND_KEYS.has(key))
      if (needsRestart) {
        await run(supervisor.dispatch({ kind: 'restart' }))
      } else if (input.imageRenderer !== undefined) {
        // Only the screens showing images change renderer; Wallpaper Engine screens are left alone
        await run(supervisor.dispatch({ kind: 'restart', kinds: ['image'] }))
      }
      // The catalog's renderers say which one draws, so the UI reads them again
      if (input.imageRenderer !== undefined) invalidation.emit('wallpaper.getWallpapers')

      return updated
    }

    async function resetSettings(): Promise<AppSettings> {
      const current = await run(settings.loadSettings)
      await run(settings.resetSettings)

      // What the user dismissed survives a reset, and so do the local folders: they are the library
      const reset = await run(
        settings.saveSettings({
          dismissedScanReminder: current.dismissedScanReminder,
          dismissedUpdateVersion: current.dismissedUpdateVersion,
          localFolders: current.localFolders,
        }),
      )

      // Start the screens again with the default settings
      await run(supervisor.dispatch({ kind: 'restart' }))

      return reset
    }

    return {
      'settings.systemTheme': () => systemTheme.getTheme,
      'settings.get': () => settings.loadSettings,
      'settings.update': (input) => Effect.promise(() => updateSettings(input)),
      'settings.reset': () => Effect.promise(resetSettings),
      'settings.defaults': () => Effect.sync(() => settings.getDefaultSettings()),
    }
  }),
)
