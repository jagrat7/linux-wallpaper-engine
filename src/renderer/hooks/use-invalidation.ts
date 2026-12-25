import { useAtomMount } from '@effect/atom-react'
import { Effect, Schedule, Stream } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import type { InvalidationKey } from '@wallpaperx/contracts/app'
import { isPlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'
import { cachedData, call, refetch, runtime, stream, type RpcTag } from '@/lib/rpc'

const activeDownloadIds = (registry: AtomRegistry.AtomRegistry): Set<string> =>
  new Set(
    cachedData(registry, 'remote.status').flatMap((status) =>
      status.downloads.map((download) => download.id),
    ),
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
    const previousDownloads = activeDownloadIds(registry)
    yield* refetch(registry, ['remote.status'], { inactive: previousDownloads.size > 0 })
    const currentDownloads = activeDownloadIds(registry)
    // A download that finished is in the library now
    if ([...previousDownloads].some((id) => !currentDownloads.has(id))) {
      yield* call('wallpaper.invalidateCache')
      yield* refetch(registry, ['wallpaper.getWallpapers'])
    }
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
