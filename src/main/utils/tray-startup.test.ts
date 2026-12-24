import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { afterAll, expect, it } from 'vite-plus/test'
import { waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { startTray } from './tray-startup'

const env = createTestEnv()
afterAll(() => env.dispose())

const watcherIs = (present: boolean) => env.stub('gdbus', [{ stdout: `(${present},)\n` }])
const checks = () => env.calls('gdbus').length
const checked = (count: number) => Effect.promise(() => waitFor(checks, (n) => n === count))
const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)))

const trayCounter = (shouldStop: () => boolean = () => false) => {
  let made = 0
  return {
    options: { createTray: () => made++, hasTray: () => made > 0, shouldStop },
    made: () => made,
  }
}

const onTestClock = <A, E>(program: Effect.Effect<A, E>) =>
  Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())))

it('makes the tray at once when the StatusNotifierWatcher is there', () =>
  onTestClock(
    Effect.gen(function* () {
      watcherIs(true)
      const before = checks()
      const tray = trayCounter()
      yield* startTray(tray.options)
      expect([checks() - before, tray.made()]).toEqual([1, 1])
    }),
  ))

it('looks again after 1, 2, 4, 8, 16 and 30 s, then makes the tray anyway', () =>
  onTestClock(
    Effect.gen(function* () {
      watcherIs(false)
      const before = checks()
      const tray = trayCounter()
      const fiber = yield* Effect.forkChild(startTray(tray.options))
      yield* checked(before + 1)

      for (const [index, seconds] of [1, 2, 4, 8, 16, 30].entries()) {
        yield* TestClock.adjust(seconds * 1000 - 1)
        yield* settle
        expect(checks()).toBe(before + index + 1)
        yield* TestClock.adjust(1)
        yield* checked(before + index + 2)
      }

      yield* Fiber.join(fiber)
      expect([checks() - before, tray.made()]).toEqual([7, 1])
    }),
  ))

it('stops looking, and makes no tray, once the app quits', () =>
  onTestClock(
    Effect.gen(function* () {
      watcherIs(false)
      const before = checks()
      let quitting = false
      const tray = trayCounter(() => quitting)
      const fiber = yield* Effect.forkChild(startTray(tray.options))
      yield* checked(before + 1)
      yield* TestClock.adjust(1000)
      yield* checked(before + 2)

      quitting = true
      yield* TestClock.adjust(2000)
      yield* Fiber.join(fiber)
      expect([checks() - before, tray.made()]).toEqual([3, 0])
    }),
  ))
