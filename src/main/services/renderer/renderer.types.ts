import type { ChildProcess } from 'node:child_process'
import type { Effect, Fiber } from 'effect'
import type { CompatibilityService } from '../compatibility'
import type { PlaylistService } from '../playlists/playlist'
import type { ProviderService } from '../providers/provider'
import type { SettingsService } from '../settings'
import type { makeDebugLog } from './renderer.utils'

/** What a start calls when a backend it handed out dies by itself, with the screens it drew. */
export type OnExit = (screens: readonly string[]) => void

/** A backend that has been spawned but not yet handed out in a session. */
export interface Launch {
  proc: ChildProcess
  /** Call once `start` hands the session out; exits before that are `start`'s to report. */
  handOut(): void
}

/** What the renderer service's layer works with, for the helpers and the daemon it hands them to. */
export interface RendererDeps {
  compatibility: CompatibilityService['Service']
  playlist: PlaylistService['Service']
  provider: ProviderService['Service']
  settings: SettingsService['Service']
  debugLog: ReturnType<typeof makeDebugLog>
  /** Runs work the engine's own events start, such as replacing one that died, until the app ends. */
  fork: (effect: Effect.Effect<void>) => Fiber.Fiber<void>
}
