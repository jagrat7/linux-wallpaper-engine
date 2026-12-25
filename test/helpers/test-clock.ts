import { Cause, Clock, Duration, Effect, Exit, Layer, ManagedRuntime, Scope } from 'effect'
import { FetchHttpClient, type HttpClient } from 'effect/http'
import { TestClock } from 'effect/testing'

// A runtime on Effect's TestClock for the remotes' tests, which move time by
// hand: the rate limit, 429 backoff, the cache and outages. `run` drives the
// clock as these tests' own clock did before the remotes used Effect's: a wait
// the code asks for, such as for the rate limit or a backoff, jumps the clock
// to its end at once, while a request's timeout (`timeoutMs`) only runs out
// when the test asks, once the request has hung that long in real time.

/** A wait on the clock, as the code asked for it. */
interface Wait {
  readonly end: number
  readonly ms: number
  /** When it began, in real time. */
  readonly since: number
  /** Its place among the waits, so a run only drives its own. */
  readonly order: number
}

export interface ClockedRuntime {
  /** The time on the clock, in epoch ms. */
  readonly now: number
  /** When each request went out, by the clock, first first. */
  readonly requests: readonly number[]
  /** Moves the clock on by `ms`, waking each wait due by then, in order. */
  advance(ms: number): Promise<void>
  /**
   * Runs `effect` to its end, jumping the clock over each wait it asks for.
   * One run at a time: run concurrent calls as one effect, with `Effect.all`.
   * With `expire`, a request's timeout runs out once it has hung for that long
   * in real time, at least 300 ms, as a hang or a stall needs.
   */
  run<A, E>(effect: Effect.Effect<A, E>, options?: { expire?: boolean }): Promise<A>
  /** Makes a remote in a scope that `dispose` closes. */
  make<A>(effect: Effect.Effect<A, never, Scope.Scope | HttpClient.HttpClient>): Promise<A>
  /** Closes the remote's scope, stopping its fibers, and the runtime. */
  dispose(): Promise<void>
}

// A wait that has not ended this long after it began is one the run waits on, not one it is about to leave behind
const SETTLED_MS = 20
const HUNG_MS = 300

/** A runtime at `start` on the clock, whose requests time out after `timeoutMs`. */
export async function clockedRuntime({
  start,
  timeoutMs,
}: {
  start: number
  timeoutMs: number
}): Promise<ClockedRuntime> {
  const waits = new Set<Wait>()
  let order = 0
  const requests: number[] = []
  // Read straight off the TestClock, so a `fetch` stub can read it while a request goes out
  let now = () => start

  // The TestClock, with each wait it is asked for written down
  const Watched = Layer.effect(
    Clock.Clock,
    TestClock.testClockWith((testClock) => {
      now = () => testClock.currentTimeMillisUnsafe()
      return Effect.succeed({
        ...testClock,
        sleep: (duration: Duration.Duration) =>
          Effect.suspend(() => {
            const ms = Duration.toMillis(duration)
            const wait: Wait = {
              end: testClock.currentTimeMillisUnsafe() + ms,
              ms,
              since: performance.now(),
              order: order++,
            }
            waits.add(wait)
            return testClock
              .sleep(duration)
              .pipe(Effect.ensuring(Effect.sync(() => waits.delete(wait))))
          }),
      })
    }),
  ).pipe(Layer.provideMerge(TestClock.layer()))

  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      Watched,
      FetchHttpClient.layer,
      // Each request's time on the clock as it goes out, through the test's own `fetch`
      Layer.succeed(FetchHttpClient.Fetch, ((input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(now())
        return globalThis.fetch(input, init)
      }) as typeof globalThis.fetch),
    ),
  )
  const scope = Scope.makeUnsafe()
  await runtime.runPromise(TestClock.setTime(start))

  const run = async <A, E>(
    effect: Effect.Effect<A, E>,
    { expire = false }: { expire?: boolean } = {},
  ): Promise<A> => {
    const from = order
    const fiber = runtime.runFork(effect)
    let exit: Exit.Exit<A, E> | undefined
    fiber.addObserver((done) => {
      exit = done
    })
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 2))
      if (exit) break
      const pending = [...waits]
        .filter((wait) => wait.order >= from)
        .toSorted((a, b) => a.end - b.end)
      const timeout = pending.find((wait) => wait.ms === timeoutMs)
      const asked = pending.find((wait) => wait.ms !== timeoutMs)
      const elapsed = (wait: Wait) => performance.now() - wait.since
      // Never past a request still in flight: it ends in real time
      if (asked && (!timeout || asked.end <= timeout.end) && elapsed(asked) >= SETTLED_MS) {
        await runtime.runPromise(TestClock.setTime(Math.max(asked.end, now())))
      } else if (expire && timeout && elapsed(timeout) >= Math.max(timeoutMs, HUNG_MS)) {
        await runtime.runPromise(TestClock.setTime(Math.max(timeout.end, now())))
      }
    }
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
  }

  return {
    get now() {
      return now()
    },
    requests,
    advance: (ms) => runtime.runPromise(TestClock.adjust(ms)),
    run,
    make: (effect) => runtime.runPromise(Scope.provide(effect, scope)),
    dispose: async () => {
      await runtime.runPromise(Scope.close(scope, Exit.void))
      await runtime.dispose()
    },
  }
}
