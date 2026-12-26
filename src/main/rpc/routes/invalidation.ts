import { Effect } from 'effect'
import { InvalidationRpcs } from '../../../shared/rpc/invalidation'
import { InvalidationService } from '../../services/invalidation'

export const InvalidationHandlers = InvalidationRpcs.toLayer(
  Effect.gen(function* () {
    const invalidation = yield* InvalidationService
    return {
      'invalidation.onInvalidate': () => invalidation.subscribe,
    }
  }),
)
