import { Effect, Queue, Stream } from 'effect'
import { InvalidationRpcs } from '../../../shared/rpc/invalidation'
import type { InvalidationKey } from '@wallpaperx/contracts/app'
import { invalidationService } from '../../services/invalidation'

export const InvalidationHandlers = InvalidationRpcs.toLayer({
  'invalidation.onInvalidate': () =>
    Stream.callback<InvalidationKey>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => invalidationService.subscribe((key) => Queue.offerUnsafe(queue, key))),
        (unsubscribe) => Effect.sync(unsubscribe),
      ),
    ),
})
