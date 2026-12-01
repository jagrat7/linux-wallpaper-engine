import type { RendererId } from '@wallpaperx/contracts/provider'
import { awwwRenderer } from './awww/awww'
import { imageRenderer } from './image/image'
import type { IRenderer } from './renderer.interface'
import { wallpaperEngineRenderer } from './wallpaper-engine/wallpaper-engine'

export type { IRenderer } from './renderer.interface'
export type { RenderSession, StartFailureReason, StartResult } from './renderer.types'
export { chooseRenderer, debugLog, detectRenderers, exitedEarly } from './renderer.utils'
export { wallpaperEngineRenderer, type ProbeResult } from './wallpaper-engine/wallpaper-engine'

/**
 * Every renderer, by id. `KIND_RENDERERS` says which draw each kind, best first;
 * `pickRenderer` in the supervisor takes the one `chooseRenderer` names.
 */
export const RENDERERS: Readonly<Record<RendererId, IRenderer>> = {
  'linux-wallpaperengine': wallpaperEngineRenderer,
  swaybg: imageRenderer,
  awww: awwwRenderer,
}
