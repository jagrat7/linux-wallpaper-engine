import { Effect } from 'effect'

/** `error` as an Error, so a failure always carries a message. */
export const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error))

/**
 * `run`'s promise as an Effect that fails with the Error it rejects with. Service
 * methods whose work is still written with promises answer through it.
 */
export const fromPromise = <A>(run: () => Promise<A>): Effect.Effect<A, Error> =>
  Effect.tryPromise({ try: () => run(), catch: toError })
