import { Effect } from 'effect'
import {
  providerDescriptor,
  type BackendAction,
  type ProviderId,
} from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { ProviderRpcs } from '../../../shared/rpc/provider'
import { backendService } from '../../services/backends/backend'
import { PROVIDERS, providerBackends } from '../../services/providers/provider'

// The backend an action is for: the one installing for cancel; else the first missing or
// broken one, or for a reinstall the first one. A provider needs one backend today
async function mutateProvider(id: ProviderId, action: BackendAction): Promise<MutationResult> {
  const { label } = providerDescriptor(id)
  if (!PROVIDERS.some((provider) => provider.descriptor.id === id)) {
    return { success: false, error: `${label} is not in this version yet.` }
  }
  const backends = providerBackends(id)
  const states = await backendService.query(backends)
  const target =
    action.kind === 'cancel'
      ? backends.find((backend) => states.get(backend.command)?.install?.state === 'running')
      : (backends.find((backend) => {
          const state = states.get(backend.command)
          return !state?.installed || Boolean(state.broken)
        }) ?? (action.kind === 'reinstall' ? backends[0] : undefined))
  if (!target) {
    return {
      success: false,
      error:
        action.kind === 'cancel'
          ? `Nothing is being installed for ${label}.`
          : `Everything ${label} needs is installed.`,
    }
  }
  return backendService.mutate({ kind: action.kind, backend: target })
}

export const ProviderHandlers = ProviderRpcs.toLayer({
  'provider.mutate': ({ provider, action }) =>
    Effect.promise(() => mutateProvider(provider, action)),
})
