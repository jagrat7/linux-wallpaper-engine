import { EventEmitter } from 'node:events'
import type { InvalidationKey } from '@wallpaperx/contracts/app'

export type { InvalidationKey }

/**
 * Announces that a query's data changed, so the renderer reads it again. Main
 * services emit; the invalidation RPC stream and the tray subscribe.
 */
class InvalidationService {
  private static instance: InvalidationService | null = null

  private emitter = new EventEmitter()

  static getInstance(): InvalidationService {
    if (!InvalidationService.instance) {
      InvalidationService.instance = new InvalidationService()
    }
    return InvalidationService.instance
  }

  /** Tells every subscriber that `key`'s data changed. */
  emit(key: InvalidationKey) {
    this.emitter.emit('invalidate', key)
  }

  /** Calls `cb` with each key emitted from now on. Returns a function that stops it. */
  subscribe(cb: (key: InvalidationKey) => void) {
    this.emitter.on('invalidate', cb)
    return () => {
      this.emitter.off('invalidate', cb)
    }
  }
}

export const invalidationService = InvalidationService.getInstance()
