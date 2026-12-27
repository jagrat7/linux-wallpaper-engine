import type {
  HostProgram,
  HostProgramInstall,
  HostProgramState,
  InstallRoute,
  ProviderHostProgram,
  ProviderSnapshot,
} from '@wallpaperx/contracts/provider'

/**
 * Where a provider stands on this machine:
 * - `installed`: in this version, every host program it needs is on PATH and starts, and it can be used.
 * - `unavailable`: installed, but it cannot be used right now; `built.status.message` says why.
 * - `needs-host-program`: in this version, but a host program it needs is missing or does not start.
 * - `coming`: not in this version yet.
 */
export type ProviderState = 'installed' | 'unavailable' | 'needs-host-program' | 'coming'

// A host program the provider cannot run with: missing, there but broken, or a version the app cannot drive
const needsWork = (entry: ProviderHostProgram): boolean =>
  !entry.installed || Boolean(entry.broken) || Boolean(entry.unusable)

export const providerState = (snapshot: ProviderSnapshot): ProviderState => {
  if (!snapshot.built) return 'coming'
  if (snapshot.hostPrograms.some(needsWork)) return 'needs-host-program'
  return snapshot.built.status.state === 'ready' ? 'installed' : 'unavailable'
}

/** Whether `state` counts as installed: usable now, or installed but unavailable. */
export const isInstalledState = (state: ProviderState): boolean =>
  state === 'installed' || state === 'unavailable'

/** What is broken with a provider, if anything: a missing, broken or unusable host program, or why it is unavailable. */
export const providerProblem = (snapshot: ProviderSnapshot): string | undefined => {
  const entry = snapshot.hostPrograms.find(needsWork)
  if (entry?.hostProgram) {
    return hostProgramProblem(entry.hostProgram, entry)
  }
  if (snapshot.built?.status.state === 'unavailable') {
    return snapshot.built.status.message ?? 'Unavailable'
  }
  return undefined
}

/**
 * What the provider's one button in Settings does:
 * - `configure`: nothing to install; open its settings.
 * - `install` / `reinstall`: a host program is missing, broken or unusable and the app can install it
 *   (`provider.mutate`). `update` when it only needs a newer version (`unusable`), so the
 *   button says Update. `last` is the install that failed or was cancelled, if any.
 * - `installing`: an install is running; show its progress, with Cancel.
 * - `manual`: a host program is missing, broken or unusable and the app cannot install it here;
 *   link `hostProgram.docsUrl`, and say `reason`.
 *
 * Undefined for a provider this version does not have.
 */
export type ProviderSetup =
  | { kind: 'configure' }
  | {
      kind: 'install' | 'reinstall'
      hostProgram: HostProgram
      route: InstallRoute
      update?: boolean
      last?: HostProgramInstall
    }
  | { kind: 'installing'; hostProgram: HostProgram; install: HostProgramInstall }
  | { kind: 'manual'; hostProgram: HostProgram; reason?: string }

export const providerSetup = (snapshot: ProviderSnapshot): ProviderSetup | undefined => {
  if (!snapshot.built) return undefined
  const running = snapshot.hostPrograms.find((entry) => entry.install?.state === 'running')
  if (running?.hostProgram && running.install) {
    return { kind: 'installing', hostProgram: running.hostProgram, install: running.install }
  }
  const entry = snapshot.hostPrograms.find(needsWork)
  if (!entry?.hostProgram) return { kind: 'configure' }
  if (!entry.route)
    return { kind: 'manual', hostProgram: entry.hostProgram, reason: entry.unsupported }
  return {
    kind: entry.installed ? 'reinstall' : 'install',
    hostProgram: entry.hostProgram,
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
 * Where an installed host program came from and its version, as Settings shows it:
 * "1.11 · pacman", "0.12.1 · AUR awww-git", "1.2.0 · GitHub release" for a build the
 * app downloaded, or "not from a package" for a file on PATH no package owns.
 * Undefined when it is not installed or was not looked up.
 */
export const hostProgramOrigin = (state: HostProgramState): string | undefined => {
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
export const needsUpdate = (state: HostProgramState): boolean =>
  state.installed && !state.broken && Boolean(state.unusable)

/** Why a host program that needs work cannot be used: it does not start, is a version the app cannot drive, or is missing. */
export const hostProgramProblem = (hostProgram: HostProgram, state: HostProgramState): string => {
  if (state.installed && state.broken) return `${hostProgram.label} does not start: ${state.broken}`
  if (state.installed && state.unusable) return state.unusable
  return `${hostProgram.label} is not installed`
}
