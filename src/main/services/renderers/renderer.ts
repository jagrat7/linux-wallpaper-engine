import type { IRenderer } from './renderer.interface'
import { wallpaperEngineRenderer } from './wallpaper-engine/wallpaper-engine'

export type { IRenderer } from './renderer.interface'
export type { RenderSession, StartFailureReason, StartResult } from './renderer.types'
export {
  BackendProcesses,
  debugLog,
  exitedEarly,
  killMatching,
  pipeOutput,
  REPLACE_GRACE_MS,
  signalBackend,
} from './renderer.utils'
export { wallpaperEngineRenderer, type ProbeResult } from './wallpaper-engine/wallpaper-engine'
export {
  BACKEND_PROCESS_PATTERN,
  backendArgPattern,
  engineArgs,
  listBackendProcesses,
  screenPattern,
  WINDOW_SCREEN,
  wallpaperArgs,
} from './wallpaper-engine/wallpaper-engine.utils'

/** Every renderer. A static list, read by `pickRenderer` in the supervisor. */
export const RENDERERS: readonly IRenderer[] = [wallpaperEngineRenderer]
