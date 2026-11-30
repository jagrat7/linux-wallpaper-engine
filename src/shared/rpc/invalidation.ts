import { Rpc, RpcGroup } from 'effect/rpc'
import type { InvalidationKey } from '../../main/services/invalidation'
import { contract } from './schema'

export const InvalidationRpcs = RpcGroup.make(
  Rpc.make('invalidation.onInvalidate', { success: contract<InvalidationKey>(), stream: true }),
)
