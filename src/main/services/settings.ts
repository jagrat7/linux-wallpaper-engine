import { Context, Effect, Layer } from 'effect'
import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import { StoreService } from './store'

/** The user's settings, kept in `settings.json` by the store service. */
export class SettingsService extends Context.Service<
  SettingsService,
  {
    /** Every setting. */
    readonly loadSettings: Effect.Effect<AppSettings>

    /** Saves the settings given, keeps the rest, and answers with all of them. */
    saveSettings(settings: Partial<AppSettings>): Effect.Effect<AppSettings>

    /** Puts every setting back to its default, and answers with them. */
    readonly resetSettings: Effect.Effect<AppSettings>

    /** A copy of the defaults. */
    getDefaultSettings(): AppSettings

    /** One setting, read at once. */
    getSetting<K extends keyof AppSettings>(key: K): AppSettings[K]

    /** Saves one setting. */
    setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void

    /** The `linux-wallpaperengine` flags `settings` asks for. */
    settingsToArgs(settings: AppSettings): string[]
  }
>()('wallpaperx/SettingsService') {
  static readonly layer = Layer.effect(
    SettingsService,
    Effect.gen(function* () {
      const store = (yield* StoreService).settings
      return SettingsService.of({
        loadSettings: Effect.sync(() => store.store),

        saveSettings: (settings) =>
          Effect.sync(() => {
            store.store = { ...store.store, ...settings }
            return store.store
          }),

        resetSettings: Effect.sync(() => {
          store.clear()
          return store.store
        }),

        getDefaultSettings: () => ({ ...DEFAULT_SETTINGS }),

        getSetting: (key) => store.get(key),

        setSetting: (key, value) => {
          store.set(key, value)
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
      })
    }),
  )
}
