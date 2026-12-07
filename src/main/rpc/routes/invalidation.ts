import { Effect, Queue, Stream } from 'effect'
import { InvalidationRpcs } from '../../../shared/rpc/invalidation'
import type { InvalidationKey } from '@wallpaperx/contracts/app'
import { InvalidationService } from '../../services/invalidation'

export const InvalidationHandlers = InvalidationRpcs.toLayer(
  Effect.gen(function* () {
    const invalidation = yield* InvalidationService
    return {
      'invalidation.onInvalidate': () =>
        Stream.callback<InvalidationKey>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => invalidation.subscribe((key) => Queue.offerUnsafe(queue, key))),
            (unsubscribe) => Effect.sync(unsubscribe),
          ),
        ),
    }
  }),
)
