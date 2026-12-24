import * as fs from 'node:fs/promises'
import { Data, Effect, Fiber, Schedule, Stream } from 'effect'

/** A download that failed for a reason of its own: the server refused or stopped sending the file, or it could not be written. */
export class DownloadFailed extends Data.TaggedError('DownloadFailed')<{
  readonly message: string
}> {}

/** `error`'s message, for an error that is not one of the app's own. */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * `effect` run once in a fiber `fork` starts, and shared by every caller that
 * asks for `key` until it ends. A caller that goes away leaves it running for
 * the others.
 */
export const joinShared = <K, A, E>(
  inFlight: Map<K, Fiber.Fiber<A, E>>,
  key: K,
  fork: (effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>,
  effect: Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  Effect.suspend(() => {
    let fiber = inFlight.get(key)
    if (!fiber) {
      const started = fork(effect)
      fiber = started
      inFlight.set(key, started)
      // Runs at once when it already ended
      started.addObserver(() => {
        if (inFlight.get(key) === started) inFlight.delete(key)
      })
    }
    return Fiber.join(fiber)
  })

/**
 * `tick` every `ms`, the first after `ms` as `setInterval` does, until it
 * answers false. Fork it into a `FiberHandle` to stop it from outside.
 */
export const every = (ms: number, tick: Effect.Effect<boolean>): Effect.Effect<void> =>
  tick.pipe(
    Effect.repeat(
      Schedule.spaced(ms).pipe(
        Schedule.setInputType<boolean>(),
        Schedule.while(({ input }) => input),
      ),
    ),
    Effect.delay(ms),
    Effect.asVoid,
  )

/**
 * Writes `body` into `file`, calling `onChunk` with each part's size once it is
 * written. The file is closed however the stream ends, interrupted included.
 */
export const writeStream = <E>(
  body: Stream.Stream<Uint8Array, E>,
  file: string,
  onChunk: (bytes: number) => Effect.Effect<void>,
): Effect.Effect<void, E | DownloadFailed> =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => fs.open(file, 'w'),
          catch: (error) => new DownloadFailed({ message: messageOf(error) }),
        }),
        (opened) => Effect.promise(() => opened.close()),
      )
      yield* Stream.runForEach(body, (chunk) =>
        Effect.tryPromise({
          try: () => handle.write(chunk),
          catch: (error) => new DownloadFailed({ message: messageOf(error) }),
        }).pipe(Effect.andThen(onChunk(chunk.byteLength))),
      )
    }),
  )

/** Runs `run` on the file system, failing with `DownloadFailed` and its message. */
export const onDisk = <A>(run: () => Promise<A>): Effect.Effect<A, DownloadFailed> =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new DownloadFailed({ message: messageOf(error) }),
  })
