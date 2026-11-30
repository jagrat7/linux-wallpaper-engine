import type { ChildProcess } from 'node:child_process'

/**
 * Why a start failed:
 * - `missing-backend`: its program is not on PATH. The UI offers Install.
 * - `unusable-backend`: its program is a version the app cannot drive (`BackendState.unusable`).
 *   The message says why. Like `missing-backend`, the screens keep what they showed.
 * - `exited-early`: the program died at once, as one that cannot show the wallpaper does.
 * - `failed`: anything else, with a message.
 */
export type StartFailureReason = 'missing-backend' | 'unusable-backend' | 'exited-early' | 'failed'

export type StartResult =
  | { ok: true; sessions: RenderSession[] }
  | { ok: false; reason: StartFailureReason; message?: string }

/** One running backend, with the functions that control it. */
export interface RenderSession {
  readonly screens: readonly string[]
  /**
   * Stops the backend and resolves once it has exited, or after a bounded wait if the
   * process lingers. `onExit` is never called for it afterwards.
   */
  stop(): Promise<void>
  /** Both missing when the backend cannot pause. False if it could not be reached. */
  pause?(): Promise<boolean>
  resume?(): Promise<boolean>
}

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

/** What a compatibility probe saw: everything the backend wrote to stderr, and whether it died by itself. */
export interface ProbeResult {
  stderr: string
  exitedEarly: boolean
}

/** A backend that has been spawned but not yet handed out in a session. */
export interface Launch {
  proc: ChildProcess
  /** Call once `start` hands the session out; exits before that are `start`'s to report. */
  handOut(): void
}
