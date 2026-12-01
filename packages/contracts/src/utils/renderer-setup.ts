import type { RendererOption } from '../provider'
import type { ProviderSetup } from './provider-state'

/**
 * What a renderer option in the picker offers, like `providerSetup` for a provider row:
 * - `ready`: it works; nothing to do.
 * - `blocked`: it cannot run on this machine, installed or not; say `reason`, offer nothing.
 * - `install` / `reinstall` / `installing` / `manual`: as for a provider, for this renderer's backend.
 */
export type RendererSetup =
  | { kind: 'ready' }
  | { kind: 'blocked'; reason: string }
  | Exclude<ProviderSetup, { kind: 'configure' }>

export const rendererSetup = (option: RendererOption): RendererSetup => {
  const { backend, install } = option
  if (install?.state === 'running') return { kind: 'installing', backend, install }
  if (option.works) return { kind: 'ready' }
  if (option.blocked) return { kind: 'blocked', reason: option.blocked }
  if (option.route) {
    return {
      kind: option.installed ? 'reinstall' : 'install',
      backend,
      route: option.route,
      ...(install && { last: install }),
    }
  }
  return { kind: 'manual', backend, reason: option.unsupported }
}

/** Why a renderer option cannot draw, if it cannot: blocked, broken, missing, or its last install failing. */
export const rendererProblem = (option: RendererOption): string | undefined => {
  if (option.works) return undefined
  if (option.blocked) return option.blocked
  if (option.install?.state === 'failed' && option.install.error) return option.install.error
  if (option.installed && option.broken) {
    return `${option.backend.label} does not start: ${option.broken}`
  }
  return `${option.backend.label} is not installed`
}
