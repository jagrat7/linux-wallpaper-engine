import { Context, Effect, Layer } from 'effect'
import { DEFAULT_REFRESH_RATE, type Display } from '@wallpaperx/contracts/display'
import { detectDisplays } from './display.utils'
import { SettingsService } from './settings'

/** The connected displays and the display session, read from the host's tools. */
export class DisplayService extends Context.Service<
  DisplayService,
  {
    /** The connected displays; one stand-in display when no tool can say. */
    readonly detectDisplays: Effect.Effect<Display[]>

    /** The refresh rate a display gets when its source has none: the user's max refresh rate, else the FPS setting. */
    getFallbackRefreshRate(): number

    /** Whether the session is X11 or Wayland, from its environment. */
    readonly getDisplaySession: Effect.Effect<'x11' | 'wayland' | 'unknown'>

    /** The highest refresh rate among the connected displays. */
    readonly getMaxRefreshRate: Effect.Effect<number>
  }
>()('wallpaperx/DisplayService') {
  static readonly layer = Layer.effect(
    DisplayService,
    Effect.gen(function* () {
      const settings = yield* SettingsService

      const getFallbackRefreshRate = () =>
        settings.getSetting('maxRefreshRate') ?? settings.getSetting('fps') ?? DEFAULT_REFRESH_RATE

      const displays = Effect.promise(() => detectDisplays(getFallbackRefreshRate))

      return DisplayService.of({
        detectDisplays: displays,

        getFallbackRefreshRate,

        getDisplaySession: Effect.sync(() => {
          const sessionType = process.env.XDG_SESSION_TYPE?.toLowerCase()

          if (sessionType === 'x11') return 'x11'
          if (sessionType === 'wayland') return 'wayland'

          // Try to detect from DISPLAY/WAYLAND_DISPLAY env vars
          if (process.env.WAYLAND_DISPLAY) return 'wayland'
          if (process.env.DISPLAY) return 'x11'

          return 'unknown'
        }),

        getMaxRefreshRate: Effect.map(displays, (list) =>
          Math.max(...list.map((display) => display.refreshRate)),
        ),
      })
    }),
  )
}
