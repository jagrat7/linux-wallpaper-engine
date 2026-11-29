import type { IRenderer } from './renderer.interface'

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
export {
  BACKEND_PROCESS_PATTERN,
  backendArgPattern,
  engineArgs,
  listBackendProcesses,
  screenPattern,
  WINDOW_SCREEN,
  wallpaperArgs,
} from './wallpaper-engine/wallpaper-engine.utils'

/** Every renderer. A static list; the Wallpaper Engine renderer joins it in JAG-199. */
export const RENDERERS: readonly IRenderer[] = []
