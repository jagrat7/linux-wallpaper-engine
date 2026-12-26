import { Effect, Fiber, Schedule } from 'effect'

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
