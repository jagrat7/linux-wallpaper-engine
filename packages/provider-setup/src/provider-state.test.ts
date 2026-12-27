import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import {
  WALLPAPER_ENGINE_HOST_PROGRAM,
  type HostProgramInstall,
  type HostProgramState,
  type InstallRoute,
  type ProviderSnapshot,
} from '@wallpaperx/contracts/provider'
import {
  isInstalledState,
  providerProblem,
  providerSetup,
  providerState,
  type ProviderState,
} from './provider-state'

const steam = (
  hostProgramInstalled: boolean,
  status: NonNullable<ProviderSnapshot['built']>['status'] = { state: 'ready' },
): ProviderSnapshot => ({
  id: 'steam',
  built: { status, wallpaperCount: 3 },
  hostPrograms: [
    {
      kind: 'wallpaper-engine',
      hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
      installed: hostProgramInstalled,
    },
  ],
})

// Steam with its host program in `state`
const steamWith = (state: HostProgramState): ProviderSnapshot => ({
  id: 'steam',
  built: { status: { state: 'ready' }, wallpaperCount: 0 },
  hostPrograms: [
    { kind: 'wallpaper-engine', hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM, ...state },
  ],
})

const route: InstallRoute = {
  method: 'aur',
  tool: 'yay',
  package: 'linux-wallpaperengine-git',
  elevated: true,
}
const install = (state: HostProgramInstall['state']): HostProgramInstall => ({
  kind: 'install',
  route,
  state,
  phase: 'building',
  output: [],
  startedAt: 0,
})

describe('providerState', () => {
  it('is installed when it is built, its host program is there and it is ready', () => {
    expect(providerState(steam(true))).toBe('installed')
  })

  it('is unavailable when installed but its status says it cannot be used', () => {
    expect(providerState(steam(true, { state: 'unavailable', message: 'No library' }))).toBe(
      'unavailable',
    )
  })

  it('needs its host program when one is missing, whatever its status', () => {
    expect(providerState(steam(false))).toBe('needs-host-program')
    expect(providerState(steam(false, { state: 'unavailable' }))).toBe('needs-host-program')
  })

  it('needs its host program when it is there but does not start', () => {
    expect(providerState(steamWith({ installed: true, broken: 'symbol lookup error' }))).toBe(
      'needs-host-program',
    )
  })

  it('is coming when this version does not have it', () => {
    expect(
      providerState({
        id: 'wallhaven',
        hostPrograms: [{ kind: 'image', hostProgram: null, installed: false }],
      }),
    ).toBe('coming')
  })
})

describe('isInstalledState', () => {
  it('counts installed and unavailable providers as installed', () => {
    const states: ProviderState[] = ['installed', 'unavailable', 'needs-host-program', 'coming']
    expect(states.map(isInstalledState)).toEqual([true, true, false, false])
  })
})

describe('providerProblem', () => {
  it('is nothing when the provider is installed and ready', () => {
    expect(providerProblem(steam(true))).toBeUndefined()
  })

  it('names the missing host program first', () => {
    expect(providerProblem(steam(false, { state: 'unavailable', message: 'No library' }))).toBe(
      'linux-wallpaperengine is not installed',
    )
  })

  it('says a broken host program does not start', () => {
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
    expect(providerProblem({ id: 'wallhaven', hostPrograms: [] })).toBeUndefined()
  })
})

describe('providerSetup', () => {
  it('configures a provider whose host programs are installed and start', () => {
    expect(providerSetup(steamWith({ installed: true }))).toEqual({ kind: 'configure' })
  })

  it('installs a missing host program when the app has a route', () => {
    expect(providerSetup(steamWith({ installed: false, route }))).toEqual({
      kind: 'install',
      hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
      route,
    })
  })

  it('reinstalls a broken host program, and carries the install that failed', () => {
    const failed = { ...install('failed'), error: 'yay exited with code 1.' }
    expect(
      providerSetup(steamWith({ installed: true, broken: 'gone', route, install: failed })),
    ).toEqual({
      kind: 'reinstall',
      hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
      route,
      last: failed,
    })
  })

  it('shows a running install', () => {
    const running = install('running')
    expect(providerSetup(steamWith({ installed: false, route, install: running }))).toEqual({
      kind: 'installing',
      hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
      install: running,
    })
  })

  it('links the docs when there is no route here', () => {
    expect(
      providerSetup(steamWith({ installed: false, unsupported: 'No package for Debian.' })),
    ).toEqual({
      kind: 'manual',
      hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
      reason: 'No package for Debian.',
    })
  })

  it('has nothing for a provider not in this version', () => {
    expect(providerSetup({ id: 'wallhaven', hostPrograms: [] })).toBeUndefined()
  })
})

const anyRoute = fc.record({
  method: fc.constantFrom('pacman', 'aur', 'nix'),
  tool: fc.constantFrom('pacman', 'paru', 'yay', 'nix'),
  package: fc.constant('linux-wallpaperengine-git'),
  elevated: fc.boolean(),
}) as fc.Arbitrary<InstallRoute>

const anyState: fc.Arbitrary<HostProgramState> = fc
  .record({
    installed: fc.boolean(),
    broken: fc.option(fc.constant('it crashed (SIGSEGV)'), { nil: undefined }),
    unusable: fc.option(fc.constant('This version cannot be used: it has no --screen-root.'), {
      nil: undefined,
    }),
    route: fc.option(anyRoute, { nil: undefined }),
    unsupported: fc.option(fc.constant('No package here.'), { nil: undefined }),
    install: fc.option(
      fc.record({
        kind: fc.constantFrom('install', 'reinstall'),
        route: anyRoute,
        state: fc.constantFrom('running', 'failed', 'cancelled'),
        phase: fc.constantFrom('starting', 'building', 'installing'),
        output: fc.constant([]),
        startedAt: fc.nat(),
      }) as fc.Arbitrary<HostProgramInstall>,
      { nil: undefined },
    ),
  })
  .map((state) => ({
    ...state,
    // A host program that is not installed cannot be broken or too old, and one that does
    // not start never ran its help, so it is never called unusable as well
    broken: state.installed ? state.broken : undefined,
    unusable: state.installed && !state.broken ? state.unusable : undefined,
  }))

describe('for any host program state', () => {
  it('gives the one button and the problem that follow from the host program state', () => {
    fc.assert(
      fc.property(anyState, (state) => {
        const snapshot = steamWith(state)
        const setup = providerSetup(snapshot)
        const needsWork = !state.installed || Boolean(state.broken) || Boolean(state.unusable)

        if (state.install?.state === 'running') {
          expect(setup).toEqual({
            kind: 'installing',
            hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
            install: state.install,
          })
        } else if (!needsWork) {
          expect(setup).toEqual({ kind: 'configure' })
        } else if (!state.route) {
          expect(setup).toEqual({
            kind: 'manual',
            hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
            reason: state.unsupported,
          })
        } else {
          expect(setup).toEqual({
            kind: state.installed ? 'reinstall' : 'install',
            hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM,
            route: state.route,
            // Only a version the app cannot drive is an update; a broken one is reinstalled
            ...(state.unusable && { update: true }),
            ...(state.install && { last: state.install }),
          })
        }
        expect(providerState(snapshot)).toBe(needsWork ? 'needs-host-program' : 'installed')
        expect(providerProblem(snapshot)).toBe(
          !state.installed
            ? 'linux-wallpaperengine is not installed'
            : state.broken
              ? `linux-wallpaperengine does not start: ${state.broken}`
              : state.unusable,
        )
      }),
      params(200),
    )
  })
})
