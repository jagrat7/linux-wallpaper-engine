import { awwwRenderer } from './awww/awww'
import { imageRenderer } from './image/image'
import type { IRendererService } from './renderer.interface'
import { debugLog, detectRenderers } from './renderer.utils'
import { wallpaperEngineRenderer } from './wallpaper-engine/wallpaper-engine'

export type { IRenderer } from './renderer.interface'
export type { ProbeResult, RenderSession, StartFailureReason, StartResult } from './renderer.types'

/** The renderers this version has. A static list, like providers and remotes; there is no registry. */
export const rendererService = {
  /**
   * Every renderer, by id. `KIND_RENDERERS` says which draw each kind, best
   * first; `pickRenderer` in the supervisor takes the one `detect` makes active.
   */
  renderers: {
    'linux-wallpaperengine': wallpaperEngineRenderer,
    swaybg: imageRenderer,
    awww: awwwRenderer,
  },

  /** The command and output of each screen's last start, kept in debug mode, for the debug panel. */
  debugLog,

  /**
   * The compatibility scan's way in: runs the Wallpaper Engine wallpaper in
   * `wallpaperPath` in a 1×1 window for up to five seconds and hands back what
   * it wrote to stderr. Resolves `undefined` when the app quits during the probe.
   */
  probe(wallpaperPath: string) {
    return wallpaperEngineRenderer.probe(wallpaperPath)
  },

  /**
   * Every kind with more than one renderer, each renderer with whether it works
   * on this machine, and the one that draws the kind (`active`). Reads the
   * settings, the backend service and the session's environment;
   * `wallpaperEngineShowing` adds awww's warning.
   */
  detect(options: { wallpaperEngineShowing?: boolean } = {}) {
    return detectRenderers(options)
  },
} satisfies IRendererService
