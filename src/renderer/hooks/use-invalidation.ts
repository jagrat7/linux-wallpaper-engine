import { invalidate, queryClient, rpcCall, rpcKey, useRpcStream } from '@/lib/rpc'
import type { RemoteStatus } from '@wallpaperx/contracts/remote'
import { isPlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'

const activeDownloadIds = (): Set<string> =>
  new Set(
    queryClient
      .getQueriesData<RemoteStatus>({ queryKey: rpcKey('remote.status') })
      .flatMap(([, status]) => status?.downloads.map((download) => download.id) ?? []),
  )

export function useInvalidation() {
  useRpcStream('invalidation.onInvalidate', undefined, (key) => {
    if (isPlaybackInvalidationKey(key)) {
      void Promise.all([invalidate('wallpaper.getActiveWallpaper'), invalidate('playlist.active')])
    } else if (key === 'remote.status') {
      const previousDownloads = activeDownloadIds()
      const refreshStatus =
        previousDownloads.size > 0
          ? queryClient.invalidateQueries({
              queryKey: rpcKey('remote.status'),
              refetchType: 'all',
            })
          : invalidate('remote.status')
      void refreshStatus.then(async () => {
        if (previousDownloads.size === 0) return
        const currentDownloads = activeDownloadIds()
        const finished = [...previousDownloads].some((id) => !currentDownloads.has(id))
        if (!finished) return
        await rpcCall('wallpaper.invalidateCache')
        await invalidate('wallpaper.getWallpapers')
      })
    } else {
      void invalidate(key)
      if (key === 'wallpaper.getWallpapers') void invalidate('wallpaper.getActiveWallpaper')
    }
  })
}
