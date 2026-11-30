import { invalidate, useRpcStream } from '@/lib/rpc'
import { isPlaybackInvalidationKey } from '../../shared/contracts/wallpaper'

export function useInvalidation() {
  useRpcStream('invalidation.onInvalidate', undefined, (key) => {
    if (isPlaybackInvalidationKey(key)) {
      // These events describe state changes, not procedure names. Update both
      // mounted clients immediately instead of waiting for their polling timers.
      void Promise.all([invalidate('wallpaper.getActiveWallpaper'), invalidate('playlist.active')])
    } else {
      void invalidate(key)
    }
  })
}
