import type { ScreenItem, WallpaperKind } from './wallpaper'

// The contract between the supervisor and the renderers in the main process
// (docs/adr/0002-renderer-owns-the-session.md)

/**
 * How wallpapers of one or more kinds are shown with one backend. The renderer
 * starts its backend itself and hands back sessions; the supervisor picks which
 * renderer to use. See docs/adr/0002-renderer-owns-the-session.md.
 */
export interface IRenderer {
  /** The wallpaper kinds this renderer can show. */
  readonly kinds: readonly WallpaperKind[]

  /**
   * Start showing `item` on `screens`. Never rejects for an expected failure.
   * Starts all the screens or none, and each screen ends up in exactly one session.
   * Checks that its programs are installed before anything else.
   * `onExit` is called if a backend dies by itself, with the screens it drew.
   * It is never called when `start` returns `ok: false`, nor after `stop()` or `shutdown()`.
   */
  start(request: {
    screens: string[]
    item: ScreenItem
    onExit(screens: readonly string[]): void
  }): Promise<StartResult>

  /**
   * Kill a backend that an earlier run left showing `item` on `screens`, such as after a crash.
   * `item` is what the screen showed before, which is how a windowed backend is found.
   * Does nothing if none is running.
   */
  clear(request: { screens: string[]; item: ScreenItem }): Promise<void>

  /** Synchronous. Stops everything this renderer started. For app quit. */
  shutdown(): void
}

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

/** What a compatibility probe saw: everything the backend wrote to stderr, and whether it died by itself. */
export interface ProbeResult {
  stderr: string
  exitedEarly: boolean
}
