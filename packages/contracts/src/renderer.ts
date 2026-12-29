import { Data, type Effect } from 'effect'

// What the renderer service hands the supervisor (docs/adr/0002-renderer-owns-the-session.md)

/**
 * Why a start failed:
 * - `engine-unavailable`: the engine itself does not run here, such as on a system older than
 *   it supports. The message says why, and the screens keep what they showed.
 * - `exited-early`: the engine died at once, as it does on a wallpaper it cannot show.
 * - `failed`: anything else, with a message.
 */
export type StartFailureReason = StartError['reason']

/** The engine does not run here; the message says why. */
export class EngineUnavailable extends Data.TaggedError('EngineUnavailable')<{
  readonly message: string
}> {
  readonly reason = 'engine-unavailable'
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
export type StartError = EngineUnavailable | ExitedEarly | StartFailed

/** What one start put on its screens, with the effects that control it. */
export interface RenderSession {
  readonly screens: readonly string[]
  /**
   * Stops the backend and ends once it has exited, or after a bounded wait if the
   * process lingers. `onExit` is never called for it afterwards.
   */
  readonly stop: Effect.Effect<void>
  /** False if the backend could not be reached. */
  readonly pause: Effect.Effect<boolean>
  readonly resume: Effect.Effect<boolean>
}

/** What a compatibility probe saw: everything the backend wrote to stderr, and whether it died by itself. */
export interface ProbeResult {
  stderr: string
  exitedEarly: boolean
}
