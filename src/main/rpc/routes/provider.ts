import { Effect } from 'effect'
import { ProviderRpcs } from '../../../shared/rpc/provider'
import { providerService } from '../../services/providers/provider'

export const ProviderHandlers = ProviderRpcs.toLayer({
  'provider.mutate': ({ provider, action }) =>
    Effect.promise(() => providerService.mutateBackends(provider, action)),
})
