import { describe, expect, it } from 'vite-plus/test'
import { WALLPAPER_ENGINE_BACKEND, type ProviderSnapshot } from '../provider'
import {
  isInstalledState,
  providerProblem,
  providerState,
  type ProviderState,
} from './provider-state'

const steam = (
  backendInstalled: boolean,
  status: NonNullable<ProviderSnapshot['built']>['status'] = { state: 'ready' },
): ProviderSnapshot => ({
  id: 'steam',
  built: { status, wallpaperCount: 3 },
  backends: [
    { kind: 'wallpaper-engine', backend: WALLPAPER_ENGINE_BACKEND, installed: backendInstalled },
  ],
})

describe('providerState', () => {
  it('is installed when it is built, its backend is there and it is ready', () => {
    expect(providerState(steam(true))).toBe('installed')
  })

  it('is unavailable when installed but its status says it cannot be used', () => {
    expect(providerState(steam(true, { state: 'unavailable', message: 'No library' }))).toBe(
      'unavailable',
    )
  })

  it('needs its backend when one is missing, whatever its status', () => {
    expect(providerState(steam(false))).toBe('needs-backend')
    expect(providerState(steam(false, { state: 'unavailable' }))).toBe('needs-backend')
  })

  it('is coming when this version does not have it', () => {
    expect(
      providerState({
        id: 'wallhaven',
        backends: [{ kind: 'image', backend: null, installed: false }],
      }),
    ).toBe('coming')
  })
})

describe('isInstalledState', () => {
  it('counts installed and unavailable providers as installed', () => {
    const states: ProviderState[] = ['installed', 'unavailable', 'needs-backend', 'coming']
    expect(states.map(isInstalledState)).toEqual([true, true, false, false])
  })
})

describe('providerProblem', () => {
  it('is nothing when the provider is installed and ready', () => {
    expect(providerProblem(steam(true))).toBeUndefined()
  })

  it('names the missing backend first', () => {
    expect(providerProblem(steam(false, { state: 'unavailable', message: 'No library' }))).toBe(
      'linux-wallpaperengine is not installed',
    )
  })

  it('says why an installed provider is unavailable', () => {
    expect(providerProblem(steam(true, { state: 'unavailable', message: 'No library' }))).toBe(
      'No library',
    )
    expect(providerProblem(steam(true, { state: 'unavailable' }))).toBe('Unavailable')
  })

  it('is nothing for a provider not in this version', () => {
    expect(providerProblem({ id: 'wallhaven', backends: [] })).toBeUndefined()
  })
})
