import type { KindRenderers, RendererId } from '@wallpaperx/contracts/provider'
import type { DebugInfo, ScreenItem, WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import type { ProbeResult, StartResult } from './renderer.types'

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

/** The renderers this version has. A static list, like providers and remotes; there is no registry. */
export interface IRendererService {
  /**
   * Every renderer, by id. `KIND_RENDERERS` says which draw each kind, best
   * first; `pickRenderer` in the supervisor takes the one `detect` makes active.
   */
  readonly renderers: Readonly<Record<RendererId, IRenderer>>

  /** The command and output of each screen's last start, kept in debug mode, for the debug panel. */
  readonly debugLog: {
    read(screen: string): DebugInfo | undefined
    clear(screen: string): void
  }

  /**
   * The compatibility scan's way in: runs the Wallpaper Engine wallpaper in
   * `wallpaperPath` in a 1×1 window for up to five seconds and hands back what
   * it wrote to stderr. Resolves `undefined` when the app quits during the probe.
   */
  probe(wallpaperPath: string): Promise<ProbeResult | undefined>

  /**
   * Every kind with more than one renderer, each renderer with whether it works
   * on this machine, and the one that draws the kind (`active`). Reads the
   * settings, the backend service and the session's environment;
   * `wallpaperEngineShowing` adds awww's warning.
   */
  detect(options?: { wallpaperEngineShowing?: boolean }): Promise<KindRenderers[]>
}
