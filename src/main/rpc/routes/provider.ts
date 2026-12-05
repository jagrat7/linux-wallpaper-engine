import { Effect } from 'effect'
import {
  isFolderAction,
  KIND_RENDERERS,
  providerDescriptor,
  RENDERER_BACKENDS,
  type BackendAction,
  type ProviderAction,
  type ProviderId,
} from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { ProviderRpcs } from '../../../shared/rpc/provider'
import { backendService } from '../../services/backends/backend'
import { PROVIDERS, providerBackends } from '../../services/providers/provider'
import { detectRenderers } from '../../services/renderers/renderer'

// A folder action goes to the provider; a backend action to its backend
async function mutateProvider(id: ProviderId, action: ProviderAction): Promise<MutationResult> {
  const provider = PROVIDERS.find((candidate) => candidate.descriptor.id === id)
  if (!provider) {
    return { success: false, error: `${providerDescriptor(id).label} is not in this version yet.` }
  }
  return isFolderAction(action) ? provider.mutate(action) : mutateBackend(id, action)
}

// The backend an action is for: the named renderer's, when it draws one of the provider's
// kinds; the one installing for cancel; else the first missing or broken one the provider
// uses now, or for a reinstall the first one. A provider uses one backend today
async function mutateBackend(id: ProviderId, action: BackendAction): Promise<MutationResult> {
  const { label, kinds } = providerDescriptor(id)
  const { renderer } = action
  if (renderer) {
    if (!kinds.some((kind) => KIND_RENDERERS[kind].includes(renderer))) {
      return { success: false, error: `${label} does not use ${renderer}.` }
    }
    return backendService.mutate({ kind: action.kind, backend: RENDERER_BACKENDS[renderer] })
  }
  const backends = providerBackends(id, await detectRenderers())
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
