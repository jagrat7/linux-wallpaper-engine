import { describe, expect, it } from 'vite-plus/test'
import type { ProviderSnapshot, ProviderStatus } from '@wallpaperx/contracts/provider'
import { providerProblem, providerState } from './provider-state'

const steam = (status: ProviderStatus): ProviderSnapshot => ({
  id: 'steam',
  built: { status, wallpaperCount: 3 },
})

describe('where a provider stands', () => {
  it('is installed when it is ready, with nothing to say', () => {
    expect(providerState(steam({ state: 'ready' }))).toBe('installed')
    expect(providerProblem(steam({ state: 'ready' }))).toBeUndefined()
  })

  it('is unavailable when it cannot be used, and says why', () => {
    const missing = steam({ state: 'unavailable', message: 'No library' })
    expect(providerState(missing)).toBe('unavailable')
    expect(providerProblem(missing)).toBe('No library')
    expect(providerProblem(steam({ state: 'unavailable' }))).toBe('Unavailable')
  })

  it('is coming when this version does not have it', () => {
    expect(providerState({ id: 'wallhaven' })).toBe('coming')
    expect(providerProblem({ id: 'wallhaven' })).toBeUndefined()
  })
})
