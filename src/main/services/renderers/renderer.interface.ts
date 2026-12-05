import type { KindRenderers, RendererId } from '@wallpaperx/contracts/provider'
import type { IRenderer, ProbeResult } from '@wallpaperx/contracts/renderer'
import type { DebugInfo } from '@wallpaperx/contracts/wallpaper'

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
