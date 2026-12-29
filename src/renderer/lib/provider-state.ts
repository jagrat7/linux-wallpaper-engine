import type { ProviderSnapshot } from '@wallpaperx/contracts/provider'

/**
 * Where a provider stands on this machine:
 * - `installed`: in this version, and it can be used.
 * - `unavailable`: in this version, but it cannot be used right now; `built.status.message` says why.
 * - `coming`: not in this version yet.
 */
export type ProviderState = 'installed' | 'unavailable' | 'coming'

export const providerState = (snapshot: ProviderSnapshot): ProviderState => {
  if (!snapshot.built) return 'coming'
  return snapshot.built.status.state === 'ready' ? 'installed' : 'unavailable'
}

/** Why a provider cannot be used right now, if it cannot. */
export const providerProblem = (snapshot: ProviderSnapshot): string | undefined =>
  snapshot.built?.status.state === 'unavailable'
    ? (snapshot.built.status.message ?? 'Unavailable')
    : undefined
