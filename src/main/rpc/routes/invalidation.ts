import { Effect } from 'effect'
import { InvalidationRpcs } from '../../../shared/rpc/invalidation'
import { InvalidationService } from '../../services/invalidation'

export const InvalidationHandlers = InvalidationRpcs.toLayer(
  Effect.gen(function* () {
    const invalidation = yield* InvalidationService
    return {
      // Each client's stream is its own subscription to the service's PubSub
      'invalidation.onInvalidate': () => invalidation.subscribe,
    }
  }),
)
