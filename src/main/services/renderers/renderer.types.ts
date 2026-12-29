import type { ChildProcess } from 'node:child_process'
import type { Effect, Fiber, Scope } from 'effect'
import type { BackendService } from '../backends/backend'
import type { CompatibilityService } from '../compatibility'
import type { PlaylistService } from '../playlists/playlist'
import type { ProviderService } from '../providers/provider'
import type { SettingsService } from '../settings'
import type { makeDebugLog } from './renderer.utils'

/** One process on this machine, as `ps` lists it. */
export interface ProcessEntry {
  pid: number
  ppid: number
  /** Its command line, the program first. */
  args: string
}

/** The programs other than the app's that draw the desktop background, by the name they run as. */
export type WallpaperToolCommand =
  | 'swaybg'
  | 'hyprpaper'
  | 'swww-daemon'
  | 'awww-daemon'
  | 'mpvpaper'
  | 'omarchy-shell'

/**
 * A program the app did not start that draws the desktop background, and so
 * shares the screens with the app's wallpapers. The app never stops it.
 */
export interface WallpaperTool {
  pid: number
  command: WallpaperToolCommand
  /** Who started it, when the app can tell from its command line. */
  owner?: 'omarchy'
  /** How the UI names it, such as "Omarchy's swaybg". */
  label: string
}

/** What a start calls when a backend it handed out dies by itself, with the screens it drew. */
export type OnExit = (screens: readonly string[]) => void

/** A backend that has been spawned but not yet handed out in a session. */
export interface Launch {
  proc: ChildProcess
  /** Call once `start` hands the session out; exits before that are `start`'s to report. */
  handOut(): void
}

/** The debug log the renderer service hands every renderer. */
export type DebugLog = ReturnType<typeof makeDebugLog>

/** The services a renderer reads, handed in by the renderer service's layer. */
export interface RendererDeps {
  backend: BackendService['Service']
  compatibility: CompatibilityService['Service']
  playlist: PlaylistService['Service']
  provider: ProviderService['Service']
  settings: SettingsService['Service']
  debugLog: DebugLog
  /** The renderer service's scope: a fiber forked into it, such as a timer, ends with the app. */
  scope: Scope.Scope
  /** Runs work a backend's own event starts, such as replacing one that died, until the app ends. */
  fork: (effect: Effect.Effect<void>) => Fiber.Fiber<void>
}
