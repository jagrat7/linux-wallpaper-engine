import { EventEmitter } from 'node:events'
import { Context, Effect, Layer } from 'effect'
import type { InvalidationKey } from '@wallpaperx/contracts/app'

/**
 * Announces that a query's data changed, so the renderer reads it again. Main
 * services emit; the invalidation RPC stream and the tray subscribe.
 */
export class InvalidationService extends Context.Service<
  InvalidationService,
  {
    /**
     * Tells every subscriber that `key`'s data changed. Synchronous, so code
     * that is not written in Effect announces through it too.
     */
    emit(key: InvalidationKey): void

    /** Calls `cb` with each key emitted from now on. Returns a function that stops it. */
    subscribe(cb: (key: InvalidationKey) => void): () => void
  }
>()('wallpaperx/InvalidationService') {
  static readonly layer = Layer.effect(
    InvalidationService,
    Effect.sync(() => {
      const emitter = new EventEmitter()
      return InvalidationService.of({
        emit: (key) => {
          emitter.emit('invalidate', key)
        },
        subscribe: (cb) => {
          emitter.on('invalidate', cb)
          return () => {
            emitter.off('invalidate', cb)
          }
        },
      })
    }),
  )
}
