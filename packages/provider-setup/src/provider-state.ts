import type {
  Backend,
  BackendInstall,
  BackendState,
  InstallRoute,
  ProviderBackend,
  ProviderSnapshot,
} from '@wallpaperx/contracts/provider'

/**
 * Where a provider stands on this machine:
 * - `installed`: in this version, every backend it needs is on PATH and starts, and it can be used.
 * - `unavailable`: installed, but it cannot be used right now; `built.status.message` says why.
 * - `needs-backend`: in this version, but a backend it needs is missing or does not start.
 * - `coming`: not in this version yet.
 */
export type ProviderState = 'installed' | 'unavailable' | 'needs-backend' | 'coming'

// A backend the provider cannot run with: missing, there but broken, or a version the app cannot drive
const needsWork = (entry: ProviderBackend): boolean =>
  !entry.installed || Boolean(entry.broken) || Boolean(entry.unusable)

export const providerState = (snapshot: ProviderSnapshot): ProviderState => {
  if (!snapshot.built) return 'coming'
  if (snapshot.backends.some(needsWork)) return 'needs-backend'
  return snapshot.built.status.state === 'ready' ? 'installed' : 'unavailable'
}

/** Whether `state` counts as installed: usable now, or installed but unavailable. */
export const isInstalledState = (state: ProviderState): boolean =>
  state === 'installed' || state === 'unavailable'

/** What is broken with a provider, if anything: a missing, broken or unusable backend, or why it is unavailable. */
export const providerProblem = (snapshot: ProviderSnapshot): string | undefined => {
  const entry = snapshot.backends.find(needsWork)
  if (entry?.backend) {
    return backendProblem(entry.backend, entry)
  }
  if (snapshot.built?.status.state === 'unavailable') {
    return snapshot.built.status.message ?? 'Unavailable'
  }
  return undefined
}

/**
 * What the provider's one button in Settings does:
 * - `configure`: nothing to install; open its settings.
 * - `install` / `reinstall`: a backend is missing, broken or unusable and the app can install it
 *   (`provider.mutate`). `update` when it only needs a newer version (`unusable`), so the
 *   button says Update. `last` is the install that failed or was cancelled, if any.
 * - `installing`: an install is running; show its progress, with Cancel.
 * - `manual`: a backend is missing, broken or unusable and the app cannot install it here;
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
      update?: boolean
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
    ...(needsUpdate(entry) && { update: true }),
    ...(entry.install && { last: entry.install }),
  }
}

const SOURCE_LABELS = {
  pacman: 'pacman',
  apt: 'apt',
  dnf: 'dnf',
  nix: 'Nix',
  release: 'GitHub release',
} as const

/**
 * Where an installed backend came from and its version, as Settings shows it:
 * "1.11 · pacman", "0.12.1 · AUR awww-git", "1.2.0 · GitHub release" for a build the
 * app downloaded, or "not from a package" for a file on PATH no package owns.
 * Undefined when it is not installed or was not looked up.
 */
export const backendOrigin = (state: BackendState): string | undefined => {
  const { source, version } = state
  if (!state.installed || !source) return undefined
  const from =
    source.kind === 'path'
      ? 'not from a package'
      : source.kind === 'aur'
        ? `AUR ${source.package}`
        : SOURCE_LABELS[source.kind]
  return version ? `${version} · ${from}` : from
}

/** Installed and starts, but too old for the app: a newer version fixes it. */
export const needsUpdate = (state: BackendState): boolean =>
  state.installed && !state.broken && Boolean(state.unusable)

/** Why a backend that needs work cannot be used: it does not start, is a version the app cannot drive, or is missing. */
export const backendProblem = (backend: Backend, state: BackendState): string => {
  if (state.installed && state.broken) return `${backend.label} does not start: ${state.broken}`
  if (state.installed && state.unusable) return state.unusable
  return `${backend.label} is not installed`
}
