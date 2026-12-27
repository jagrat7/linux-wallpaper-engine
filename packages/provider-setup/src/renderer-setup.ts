import type { RendererOption } from '@wallpaperx/contracts/provider'
import { hostProgramProblem, needsUpdate, type ProviderSetup } from './provider-state'

/**
 * What a renderer option in the picker offers, like `providerSetup` for a provider row:
 * - `ready`: it works; nothing to do.
 * - `blocked`: it cannot run on this machine, installed or not; say `reason`, offer nothing.
 * - `install` / `reinstall` / `installing` / `manual`: as for a provider, for this renderer's host program.
 */
export type RendererSetup =
  | { kind: 'ready' }
  | { kind: 'blocked'; reason: string }
  | Exclude<ProviderSetup, { kind: 'configure' }>

export const rendererSetup = (option: RendererOption): RendererSetup => {
  const { hostProgram, install } = option
  if (install?.state === 'running') return { kind: 'installing', hostProgram, install }
  if (option.works) return { kind: 'ready' }
  if (option.blocked) return { kind: 'blocked', reason: option.blocked }
  if (option.route) {
    return {
      kind: option.installed ? 'reinstall' : 'install',
      hostProgram,
      route: option.route,
      ...(needsUpdate(option) && { update: true }),
      ...(install && { last: install }),
    }
  }
  return { kind: 'manual', hostProgram, reason: option.unsupported }
}

/** Why a renderer option cannot draw, if it cannot: blocked, its last install failing, broken, too old, or missing. */
export const rendererProblem = (option: RendererOption): string | undefined => {
  if (option.works) return undefined
  if (option.blocked) return option.blocked
  if (option.install?.state === 'failed' && option.install.error) return option.install.error
  return hostProgramProblem(option.hostProgram, option)
}
