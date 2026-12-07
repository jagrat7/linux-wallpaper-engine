import { Effect } from 'effect'
import { ProviderRpcs } from '../../../shared/rpc/provider'
import { ProviderService } from '../../services/providers/provider'

export const ProviderHandlers = ProviderRpcs.toLayer(
  Effect.gen(function* () {
    const provider = yield* ProviderService
    return {
      'provider.mutate': ({ provider: id, action }) => provider.mutate({ ...action, provider: id }),
    }
  }),
)
