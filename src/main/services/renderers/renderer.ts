import type { IRenderer } from './renderer.interface'
import { wallpaperEngineRenderer } from './wallpaper-engine/wallpaper-engine'

export type { IRenderer } from './renderer.interface'
export type { RenderSession, StartFailureReason, StartResult } from './renderer.types'
export { debugLog, exitedEarly } from './renderer.utils'
export { wallpaperEngineRenderer, type ProbeResult } from './wallpaper-engine/wallpaper-engine'
export { WINDOW_SCREEN } from './wallpaper-engine/wallpaper-engine.utils'

/** Every renderer. A static list, read by `pickRenderer` in the supervisor. */
export const RENDERERS: readonly IRenderer[] = [wallpaperEngineRenderer]
