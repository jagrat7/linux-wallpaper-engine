import { describe, expect, it } from 'vite-plus/test'
import {
  WALLPAPER_ENGINE_BACKEND,
  type BackendInstall,
  type BackendState,
  type InstallRoute,
  type ProviderSnapshot,
} from '../provider'
import {
  isInstalledState,
  providerProblem,
  providerSetup,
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

// Steam with its backend in `state`
const steamWith = (state: BackendState): ProviderSnapshot => ({
  id: 'steam',
  built: { status: { state: 'ready' }, wallpaperCount: 0 },
  backends: [{ kind: 'wallpaper-engine', backend: WALLPAPER_ENGINE_BACKEND, ...state }],
})

const route: InstallRoute = {
  method: 'aur',
  tool: 'yay',
  package: 'linux-wallpaperengine-git',
  elevated: true,
}
const install = (state: BackendInstall['state']): BackendInstall => ({
  kind: 'install',
  route,
  state,
  phase: 'building',
  output: [],
  startedAt: 0,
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

  it('needs its backend when it is there but does not start', () => {
    expect(providerState(steamWith({ installed: true, broken: 'symbol lookup error' }))).toBe(
      'needs-backend',
    )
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

  it('says a broken backend does not start', () => {
    expect(providerProblem(steamWith({ installed: true, broken: 'it crashed (SIGSEGV)' }))).toBe(
      'linux-wallpaperengine does not start: it crashed (SIGSEGV)',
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

describe('providerSetup', () => {
  it('configures a provider whose backends are installed and start', () => {
    expect(providerSetup(steamWith({ installed: true }))).toEqual({ kind: 'configure' })
  })

  it('installs a missing backend when the app has a route', () => {
    expect(providerSetup(steamWith({ installed: false, route }))).toEqual({
      kind: 'install',
      backend: WALLPAPER_ENGINE_BACKEND,
      route,
    })
  })

  it('reinstalls a broken backend, and carries the install that failed', () => {
    const failed = { ...install('failed'), error: 'yay exited with code 1.' }
    expect(
      providerSetup(steamWith({ installed: true, broken: 'gone', route, install: failed })),
    ).toEqual({ kind: 'reinstall', backend: WALLPAPER_ENGINE_BACKEND, route, last: failed })
  })

  it('shows a running install', () => {
    const running = install('running')
    expect(providerSetup(steamWith({ installed: false, route, install: running }))).toEqual({
      kind: 'installing',
      backend: WALLPAPER_ENGINE_BACKEND,
      install: running,
    })
  })

  it('links the docs when there is no route here', () => {
    expect(
      providerSetup(steamWith({ installed: false, unsupported: 'No package for Debian.' })),
    ).toEqual({
      kind: 'manual',
      backend: WALLPAPER_ENGINE_BACKEND,
      reason: 'No package for Debian.',
    })
  })

  it('has nothing for a provider not in this version', () => {
    expect(providerSetup({ id: 'wallhaven', backends: [] })).toBeUndefined()
  })
})
