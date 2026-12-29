import { Effect } from 'effect'
import { SettingsRpcs } from '../../../shared/rpc/settings'
import type { AppSettings } from '@wallpaperx/contracts/app'
import { InvalidationService } from '../../services/invalidation'
import { SettingsService } from '../../services/settings'
import { RotationService } from '../../services/rotation/rotation'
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
    const rotation = yield* RotationService
    const supervisor = yield* SupervisorService
    const systemTheme = yield* SystemThemeService

    // Every screen again, through the rotation service: window mode moves a playlist too
    const restart = rotation.dispatch({ kind: 'restore' })

    const updateSettings = (input: Partial<AppSettings>) =>
      Effect.gen(function* () {
        const updated = yield* settings.saveSettings(input)

        // Write / delete autostart file on update
        if (input.launchOnLogin !== undefined) {
          yield* setAutostart(input.launchOnLogin)
        }

        // Only restart the screens if backend-relevant settings changed
        const needsRestart = Object.keys(input).some((key) => BACKEND_KEYS.has(key))
        if (needsRestart) {
          yield* restart
        } else if (input.imageRenderer !== undefined) {
          // Only the screens showing images change renderer; Wallpaper Engine screens are left alone
          yield* Effect.orDie(supervisor.dispatch({ kind: 'restart', kinds: ['image'] }))
        }
        // The sun rises at another time there, which can make it the other list's turn
        if (input.city !== undefined) yield* rotation.dispatch({ kind: 'reload' })
        // The catalog's renderers say which one draws, so the UI reads them again
        if (input.imageRenderer !== undefined) invalidation.emit('wallpaper.getWallpapers')

        return updated
      })

    const resetSettings = Effect.gen(function* () {
      const current = yield* settings.loadSettings
      yield* settings.resetSettings

      // What the user dismissed survives a reset, and so do the local folders: they are the library
      const reset = yield* settings.saveSettings({
        dismissedScanReminder: current.dismissedScanReminder,
        dismissedUpdateVersion: current.dismissedUpdateVersion,
        localFolders: current.localFolders,
      })

      // Start the screens again with the default settings
      yield* restart

      return reset
    })

    return {
      'settings.systemTheme': () => systemTheme.getTheme({ fresh: true }),
      'settings.get': () => settings.loadSettings,
      'settings.update': (input) => updateSettings(input),
      'settings.reset': () => resetSettings,
      'settings.defaults': () => Effect.sync(() => settings.getDefaultSettings()),
    }
  }),
)
