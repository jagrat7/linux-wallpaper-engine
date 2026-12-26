import { Cause, Effect } from 'effect'

/** `error` as an Error, so a failure always carries a message. */
export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error))

/**
 * `run`'s promise as an Effect that fails with the Error it rejects with. Service
 * methods whose work is still written with promises answer through it.
 */
export const fromPromise = <A>(run: () => Promise<A>): Effect.Effect<A, Error> =>
  Effect.tryPromise({ try: () => run(), catch: toError })

/**
 * `effect`, logging how it failed or died as an error after `message`, for work
 * nothing waits on, such as what main starts from an Electron event. An
 * interruption, such as the runtime being disposed at quit, is not logged.
 */
export const logFailures =
  (message: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | void, never, R> =>
    Effect.catchCause(effect, (cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logError(message, cause),
    )
