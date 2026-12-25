import { Effect } from 'effect'
import { ProviderRpcs } from '../../../shared/rpc/provider'
import { ProviderService } from '../../services/providers/provider'

export const ProviderHandlers = ProviderRpcs.toLayer(
  Effect.gen(function* () {
    const provider = yield* ProviderService
    return {
      // A refusal from the library is answered in its own words
      'provider.mutate': ({ provider: id, action }) =>
        provider
          .mutate({ ...action, provider: id })
          .pipe(
            Effect.catchTag('ProviderRejected', ({ message }) =>
              Effect.succeed({ success: false, error: message }),
            ),
          ),
    }
  }),
)
