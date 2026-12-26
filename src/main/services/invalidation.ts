import { Context, Effect, Layer, PubSub, Stream } from 'effect'
import type { InvalidationKey } from '@wallpaperx/contracts/app'

/**
 * Announces that a query's data changed, so the renderer reads it again. Main
 * services emit; the invalidation RPC stream and the tray subscribe. The keys go
 * through a PubSub, which shuts down when the layer is released and ends every
 * subscription with it.
 */
export class InvalidationService extends Context.Service<
  InvalidationService,
  {
    /**
     * Tells every subscriber that `key`'s data changed. Synchronous, so code
     * that is not written in Effect announces through it too. The PubSub is
     * unbounded, so a key is never dropped and an emit never waits.
     */
    emit(key: InvalidationKey): void

    /**
     * Each key emitted while the stream runs, in order. Every run is its own
     * subscription, made when the stream starts; a subscriber waiting for keys
     * gets each one as it is emitted.
     */
    readonly subscribe: Stream.Stream<InvalidationKey>
  }
>()('wallpaperx/InvalidationService') {
  static readonly layer = Layer.effect(
    InvalidationService,
    Effect.gen(function* () {
      const keys = yield* PubSub.unbounded<InvalidationKey>()
      yield* Effect.addFinalizer(() => PubSub.shutdown(keys))
      return InvalidationService.of({
        emit: (key) => {
          PubSub.publishUnsafe(keys, key)
        },
        subscribe: Stream.fromPubSub(keys),
      })
    }),
  )
}
