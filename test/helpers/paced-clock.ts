import { Clock, Duration, Effect, Layer } from 'effect'
import { TestClock } from 'effect/testing'

// Waits shorter than this are a program's own, such as the moment a killed
// backend gets to let go of its screen, or a debounce
const REAL_BELOW_MS = 1000

/**
 * A clock for the tests of what happens over minutes with programs that run in
 * real time. `bootApp(env, { layer })` with its `layer` reads `start` and moves
 * only when the test says so (`app.run(TestClock.adjust(ms))`), as a playlist's
 * interval needs, while a wait under a second passes in real time, as the
 * backends' grace periods need. `suspend(ms)` moves the time read and no wait,
 * as a suspended machine does.
 *
 * `currentTimeMillisUnsafe`, which Effect's own operators measure with, counts the
 * real time that passed too, so a debounce ends. Services read
 * `Clock.currentTimeMillis`, which is exact.
 */
export const pacedClock = (start: number) => {
  // The TestClock starts at 0; the time read is ahead of it by this
  let ahead = start
  const paced = TestClock.testClockWith((testClock) => {
    const now = () => testClock.currentTimeMillisUnsafe() + ahead
    const booted = performance.now()
    return Effect.succeed({
      ...testClock,
      currentTimeMillisUnsafe: () => now() + performance.now() - booted,
      currentTimeMillis: Effect.sync(now),
      sleep: (duration: Duration.Duration) => {
        const ms = Duration.toMillis(duration)
        return ms < REAL_BELOW_MS
          ? Effect.callback<void>((resume) => {
              const timer = setTimeout(() => resume(Effect.void), ms)
              return Effect.sync(() => clearTimeout(timer))
            })
          : testClock.sleep(duration)
      },
    })
  })
  const layer: Layer.Layer<never> = Layer.effect(Clock.Clock, paced).pipe(
    Layer.provideMerge(TestClock.layer()),
  )
  return {
    layer,
    suspend(ms: number) {
      ahead += ms
    },
  }
}
