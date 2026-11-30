import type { IRenderer } from './renderer.interface'

export type { IRenderer } from './renderer.interface'
export type { RenderSession, StartFailureReason, StartResult } from './renderer.types'
export { signalBackend } from './renderer.utils'
export {
  BACKEND_PROCESS_PATTERN,
  backendArgPattern,
  listBackendProcesses,
  screenPattern,
} from './wallpaper-engine/wallpaper-engine.utils'

/** Every renderer. A static list; the Wallpaper Engine renderer joins it in JAG-199. */
export const RENDERERS: readonly IRenderer[] = []
