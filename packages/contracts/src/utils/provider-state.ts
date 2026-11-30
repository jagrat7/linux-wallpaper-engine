import type {
  Backend,
  BackendInstall,
  InstallRoute,
  ProviderBackend,
  ProviderSnapshot,
} from '../provider'

/**
 * Where a provider stands on this machine:
 * - `installed`: in this version, every backend it needs is on PATH and starts, and it can be used.
 * - `unavailable`: installed, but it cannot be used right now; `built.status.message` says why.
 * - `needs-backend`: in this version, but a backend it needs is missing or does not start.
 * - `coming`: not in this version yet.
 */
export type ProviderState = 'installed' | 'unavailable' | 'needs-backend' | 'coming'

// A backend the provider cannot run with: missing, or there but broken
const needsWork = (entry: ProviderBackend): boolean => !entry.installed || Boolean(entry.broken)

export const providerState = (snapshot: ProviderSnapshot): ProviderState => {
  if (!snapshot.built) return 'coming'
  if (snapshot.backends.some(needsWork)) return 'needs-backend'
  return snapshot.built.status.state === 'ready' ? 'installed' : 'unavailable'
}

/** Whether `state` counts as installed: usable now, or installed but unavailable. */
export const isInstalledState = (state: ProviderState): boolean =>
  state === 'installed' || state === 'unavailable'

/** What is broken with a provider, if anything: a missing or broken backend, or why it is unavailable. */
export const providerProblem = (snapshot: ProviderSnapshot): string | undefined => {
  const entry = snapshot.backends.find(needsWork)
  if (entry?.backend) {
    return entry.installed
      ? `${entry.backend.label} does not start: ${entry.broken}`
      : `${entry.backend.label} is not installed`
  }
  if (snapshot.built?.status.state === 'unavailable') {
    return snapshot.built.status.message ?? 'Unavailable'
  }
  return undefined
}

/**
 * What the provider's one button in Settings does:
 * - `configure`: nothing to install; open its settings.
 * - `install` / `reinstall`: a backend is missing or broken and the app can install it
 *   (`provider.mutate`). `last` is the install that failed or was cancelled, if any.
 * - `installing`: an install is running; show its progress, with Cancel.
 * - `manual`: a backend is missing or broken and the app cannot install it here;
 *   link `backend.docsUrl`, and say `reason`.
 *
 * Undefined for a provider this version does not have.
 */
export type ProviderSetup =
  | { kind: 'configure' }
  | {
      kind: 'install' | 'reinstall'
      backend: Backend
      route: InstallRoute
      last?: BackendInstall
    }
  | { kind: 'installing'; backend: Backend; install: BackendInstall }
  | { kind: 'manual'; backend: Backend; reason?: string }

export const providerSetup = (snapshot: ProviderSnapshot): ProviderSetup | undefined => {
  if (!snapshot.built) return undefined
  const running = snapshot.backends.find((entry) => entry.install?.state === 'running')
  if (running?.backend && running.install) {
    return { kind: 'installing', backend: running.backend, install: running.install }
  }
  const entry = snapshot.backends.find(needsWork)
  if (!entry?.backend) return { kind: 'configure' }
  if (!entry.route) return { kind: 'manual', backend: entry.backend, reason: entry.unsupported }
  return {
    kind: entry.installed ? 'reinstall' : 'install',
    backend: entry.backend,
    route: entry.route,
    ...(entry.install && { last: entry.install }),
  }
}
