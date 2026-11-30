import type { ProviderSnapshot } from '../provider'

/**
 * Where a provider stands on this machine:
 * - `installed`: in this version, every backend it needs is on PATH, and it can be used.
 * - `unavailable`: installed, but it cannot be used right now; `built.status.message` says why.
 * - `needs-backend`: in this version, but a backend it needs is missing.
 * - `coming`: not in this version yet.
 *
 * Until the app installs providers itself (JAG-239), a provider counts as
 * installed when its backends are there.
 */
export type ProviderState = 'installed' | 'unavailable' | 'needs-backend' | 'coming'

export const providerState = (snapshot: ProviderSnapshot): ProviderState => {
  if (!snapshot.built) return 'coming'
  if (snapshot.backends.some((entry) => !entry.installed)) return 'needs-backend'
  return snapshot.built.status.state === 'ready' ? 'installed' : 'unavailable'
}

/** Whether `state` counts as installed: usable now, or installed but unavailable. */
export const isInstalledState = (state: ProviderState): boolean =>
  state === 'installed' || state === 'unavailable'

/** What is broken with a provider, if anything: a missing backend, or why it is unavailable. */
export const providerProblem = (snapshot: ProviderSnapshot): string | undefined => {
  const missing = snapshot.backends.find((entry) => !entry.installed)?.backend
  if (missing) return `${missing.label} is not installed`
  if (snapshot.built?.status.state === 'unavailable') {
    return snapshot.built.status.message ?? 'Unavailable'
  }
  return undefined
}
