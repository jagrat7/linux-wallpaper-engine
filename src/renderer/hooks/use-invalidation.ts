import { useAtomMount } from '@effect/atom-react'
import { Effect, Schedule, Semaphore, Stream } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import type { InvalidationKey } from '@wallpaperx/contracts/app'
import { REMOTE_IDS } from '@wallpaperx/contracts/remote'
import { isPlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'
import { cachedData, call, refetch, runtime, stream, type RpcTag } from '@/lib/rpc'

// One at a time: of two rescans at once, one can answer from before the other's download
const oneRefresh = Semaphore.makeUnsafe(1)

/**
 * When a download is over, the library is rescanned before the download leaves the
 * status, so its button goes from the progress to Apply without offering Download between.
 */
const refreshRemoteStatus = Effect.fnUntraced(
  function* (registry: AtomRegistry.AtomRegistry) {
    const shown = REMOTE_IDS.flatMap((remote) =>
      cachedData(registry, 'remote.status', { remote }).flatMap(({ downloads }) =>
        downloads.map(({ id }) => ({ remote, id })),
      ),
    )
    const statuses = yield* Effect.forEach(new Set(shown.map(({ remote }) => remote)), (remote) =>
      Effect.map(call('remote.status', { remote }), ({ downloads }) => ({ remote, downloads })),
    )
    const isRunning = (download: (typeof shown)[number]) =>
      statuses.some(
        ({ remote, downloads }) =>
          remote === download.remote && downloads.some(({ id }) => id === download.id),
      )
    if (shown.some((download) => !isRunning(download))) {
      yield* call('wallpaper.invalidateCache')
      yield* refetch(registry, ['wallpaper.getWallpapers'])
    }
    yield* refetch(registry, ['remote.status'], { inactive: shown.length > 0 })
  },
  (refresh) => oneRefresh.withPermit(refresh),
)

// The queries that read what another one's change is about: the library names what a
// screen shows, and with the desktop's theme says what a playlist's rules stand for
const ALSO_CHANGES: Partial<Record<InvalidationKey, RpcTag[]>> = {
  'wallpaper.getWallpapers': ['wallpaper.getActiveWallpaper', 'playlist.list'],
  'settings.systemTheme': ['playlist.list'],
}

const onInvalidate = Effect.fnUntraced(function* (key: InvalidationKey) {
  const registry = yield* AtomRegistry.AtomRegistry
  if (isPlaybackInvalidationKey(key)) {
    yield* refetch(registry, ['wallpaper.getActiveWallpaper', 'playlist.active'])
  } else if (key === 'remote.status') {
    yield* refreshRemoteStatus(registry)
  } else {
    yield* refetch(registry, [key, ...(ALSO_CHANGES[key] ?? [])])
  }
})

// Follows main's invalidation events for the app's lifetime, and resubscribes after the connection drops
const invalidationAtom = runtime.atom(
  Stream.unwrap(stream('invalidation.onInvalidate', undefined)).pipe(
    Stream.runForEach((key) => Effect.forkChild(Effect.ignore(onInvalidate(key)))),
    Effect.retry(Schedule.spaced('1 second')),
  ),
)

/** Refetches the queries main announces have changed. */
export function useInvalidation() {
  useAtomMount(invalidationAtom)
}
