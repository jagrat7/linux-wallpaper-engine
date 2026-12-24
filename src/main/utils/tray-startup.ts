import { Effect, Schedule } from 'effect'
import { hostExecAsync } from './host'

const STATUS_NOTIFIER_WATCHER = 'org.kde.StatusNotifierWatcher'
const STATUS_NOTIFIER_WATCHER_COMMAND = [
  'gdbus call --session',
  '--dest org.freedesktop.DBus',
  '--object-path /org/freedesktop/DBus',
  '--method org.freedesktop.DBus.NameHasOwner',
  STATUS_NOTIFIER_WATCHER,
].join(' ')

/**
 * How long to wait before looking for the StatusNotifierWatcher again: 1, 2, 4, 8
 * and 16 s, then 30 s, six times in all. A bar that starts up to a minute after
 * the app still gets the tray.
 */
export const TRAY_STARTUP_RETRY = Schedule.min([
  Schedule.exponential('1 second'),
  Schedule.spaced('30 seconds'),
]).pipe(Schedule.upTo({ times: 6 }))

interface TrayStartupOptions {
  createTray: () => void
  hasTray: () => boolean
  shouldStop: () => boolean
}

/** Whether the session bus has no StatusNotifierWatcher yet. A check that fails counts as one being there. */
const statusNotifierWatcherMissing = Effect.tryPromise(() =>
  hostExecAsync(STATUS_NOTIFIER_WATCHER_COMMAND),
).pipe(
  Effect.map(({ stdout }) => stdout.includes('false')),
  Effect.orElseSucceed(() => false),
)

/**
 * Makes the tray once the bar's StatusNotifierWatcher is on the session bus, or
 * when TRAY_STARTUP_RETRY runs out: a tray made before the watcher is there never
 * shows. Stops looking, and makes none, once `shouldStop` is true or a tray exists.
 * The waits are on the Clock, so interrupting the fiber ends them.
 */
export const startTray = ({
  createTray,
  hasTray,
  shouldStop,
}: TrayStartupOptions): Effect.Effect<void> =>
  statusNotifierWatcherMissing.pipe(
    Effect.repeat({
      schedule: TRAY_STARTUP_RETRY,
      while: (missing) => missing && !shouldStop() && !hasTray(),
    }),
    Effect.andThen(
      Effect.sync(() => {
        if (!shouldStop() && !hasTray()) createTray()
      }),
    ),
  )
