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
    // These events describe state changes, not procedure names. Update both
    // mounted clients immediately instead of waiting for their polling timers.
    return yield* refetch(registry, ['wallpaper.getActiveWallpaper', 'playlist.active'])
  }
  if (key !== 'remote.status') return yield* refetch(registry, [key])
  const previousDownloads = activeDownloadIds(registry)
  yield* refetch(registry, ['remote.status'], { inactive: previousDownloads.size > 0 })
  if (previousDownloads.size === 0) return
  const currentDownloads = activeDownloadIds(registry)
  if (![...previousDownloads].some((id) => !currentDownloads.has(id))) return
  yield* call('wallpaper.invalidateCache')
  yield* refetch(registry, ['wallpaper.getWallpapers'])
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
