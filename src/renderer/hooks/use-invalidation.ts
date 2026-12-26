import { useAtomMount } from '@effect/atom-react'
import { Effect, Schedule, Stream } from 'effect'
import { AtomRegistry } from 'effect/reactivity'
import type { InvalidationKey } from '@wallpaperx/contracts/app'
import { isPlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'
import { cachedData, call, refetch, runtime, stream } from '@/lib/rpc'

const activeDownloadIds = (registry: AtomRegistry.AtomRegistry): Set<string> =>
  new Set(
    cachedData(registry, 'remote.status').flatMap((status) =>
      status.downloads.map((download) => download.id),
    ),
  )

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
    // What a screen shows is named by the library, so a rename there changes both
    yield* refetch(
      registry,
      key === 'wallpaper.getWallpapers' ? [key, 'wallpaper.getActiveWallpaper'] : [key],
    )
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
