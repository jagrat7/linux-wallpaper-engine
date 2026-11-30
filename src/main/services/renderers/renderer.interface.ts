import type { ScreenItem, WallpaperKind } from '../../../shared/contracts/wallpaper'
import type { StartResult } from './renderer.types'

/**
 * How wallpapers of one or more kinds are shown with one backend. The renderer
 * starts its backend itself and hands back sessions; the supervisor picks which
 * renderer to use. See docs/adr/0002-renderer-owns-the-session.md.
 */
export interface IRenderer {
  /** The wallpaper kinds this renderer can show. */
  readonly kinds: readonly WallpaperKind[]

  /**
   * Start showing `item` on `screens`. Never rejects for an expected failure.
   * Starts all the screens or none, and each screen ends up in exactly one session.
   * Checks that its programs are installed before anything else.
   * `onExit` is called if a backend dies by itself, with the screens it drew.
   * It is never called when `start` returns `ok: false`, nor after `stop()` or `shutdown()`.
   */
  start(request: {
    screens: string[]
    item: ScreenItem
    onExit(screens: readonly string[]): void
  }): Promise<StartResult>

  /**
   * Kill a backend that an earlier run left showing `item` on `screens`, such as after a crash.
   * `item` is what the screen showed before, which is how a windowed backend is found.
   * Does nothing if none is running.
   */
  clear(request: { screens: string[]; item: ScreenItem }): Promise<void>

  /** Synchronous. Stops everything this renderer started. For app quit. */
  shutdown(): void
}
