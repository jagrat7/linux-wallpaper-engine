import { EventEmitter } from 'node:events'
import type { PlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'

export type InvalidationKey =
  | 'wallpaper.getWallpapers'
  | 'wallpaper.getCompatibilityMap'
  | PlaybackInvalidationKey
  | 'display.list'
  | 'settings.systemTheme'
  | 'app.updateStatus'
  | 'remote.status'
  | 'remote.controls'

const emitter = new EventEmitter()

export const invalidationService = {
  emit(key: InvalidationKey) {
    emitter.emit('invalidate', key)
  },
  subscribe(cb: (key: InvalidationKey) => void) {
    emitter.on('invalidate', cb)
    return () => {
      emitter.off('invalidate', cb)
    }
  },
}
