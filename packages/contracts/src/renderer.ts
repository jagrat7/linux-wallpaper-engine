import { Data, type Effect } from 'effect'
import type { ScreenItem, WallpaperKind } from './wallpaper'

// The contract between the supervisor and the renderers in the main process
// (docs/adr/0002-renderer-owns-the-session.md)

/**
 * How wallpapers of one or more kinds are shown with one host program. The renderer
 * starts its host program itself and hands back sessions; the supervisor picks which
 * renderer to use. See docs/adr/0002-renderer-owns-the-session.md.
 */
export interface IRenderer {
  /** The wallpaper kinds this renderer can show. */
  readonly kinds: readonly WallpaperKind[]

  /**
   * Start showing `item` on `screens`. An expected failure is a `StartError`.
   * Starts all the screens or none, and each screen ends up in exactly one session.
   * Checks that its programs are installed before anything else. A host program it
   * spawned dies with it when it fails or is interrupted.
   * `onExit` is called if a host program dies by itself, with the screens it drew.
   * It is never called when `start` fails, nor after `stop` or `shutdown()`.
   */
  start(request: {
    screens: string[]
    item: ScreenItem
    onExit(screens: readonly string[]): void
  }): Effect.Effect<RenderSession[], StartError>

  /**
   * Kill a host program that an earlier run left showing `item` on `screens`, such as after a crash.
   * `item` is what the screen showed before, which is how a windowed host program is found.
   * Does nothing if none is running.
   */
  clear(request: { screens: string[]; item: ScreenItem }): Effect.Effect<void>

  /** Synchronous. Stops everything this renderer started. For app quit. */
  shutdown(): void
}

/**
 * Why a start failed:
 * - `missing-host-program`: its program is not on PATH. The UI offers Install.
 * - `unusable-host-program`: its program is a version the app cannot drive (`HostProgramState.unusable`).
 *   The message says why. Like `missing-host-program`, the screens keep what they showed.
 * - `exited-early`: the program died at once, as one that cannot show the wallpaper does.
 * - `failed`: anything else, with a message.
 */
export type StartFailureReason =
  | 'missing-host-program'
  | 'unusable-host-program'
  | 'exited-early'
  | 'failed'

/** The start's program is not on PATH. The UI offers Install. */
export class MissingHostProgram extends Data.TaggedError('MissingHostProgram')<{
  readonly message: string
}> {
  readonly reason = 'missing-host-program'
}

/** The start's program is a version the app cannot drive; the message says why. */
export class UnusableHostProgram extends Data.TaggedError('UnusableHostProgram')<{
  readonly message: string
}> {
  readonly reason = 'unusable-host-program'
}

/** The program died at once, as one that cannot show the wallpaper does. */
export class ExitedEarly extends Data.TaggedError('ExitedEarly')<{
  readonly message?: string
}> {
  readonly reason = 'exited-early'
}

/** Any other failed start, such as a wallpaper the library does not have, or the app quitting. */
export class StartFailed extends Data.TaggedError('StartFailed')<{
  readonly message: string
}> {
  readonly reason = 'failed'
}

/** A start that failed, each by its `reason`. */
export type StartError = MissingHostProgram | UnusableHostProgram | ExitedEarly | StartFailed

/** One running host program, with the effects that control it. */
export interface RenderSession {
  readonly screens: readonly string[]
  /**
   * Stops the host program and ends once it has exited, or after a bounded wait if the
   * process lingers. `onExit` is never called for it afterwards.
   */
  readonly stop: Effect.Effect<void>
  /** Both missing when the host program cannot pause. False if it could not be reached. */
  readonly pause?: Effect.Effect<boolean>
  readonly resume?: Effect.Effect<boolean>
}

/** What a compatibility probe saw: everything the host program wrote to stderr, and whether it died by itself. */
export interface ProbeResult {
  stderr: string
  exitedEarly: boolean
}
