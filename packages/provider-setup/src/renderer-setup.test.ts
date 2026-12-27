import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import {
  AWWW_HOST_PROGRAM,
  IMAGE_HOST_PROGRAM,
  type HostProgramInstall,
  type InstallRoute,
  type RendererOption,
} from '@wallpaperx/contracts/provider'
import { rendererProblem, rendererSetup } from './renderer-setup'

const route: InstallRoute = { method: 'pacman', tool: 'pacman', package: 'awww', elevated: true }
const awww = (state: Partial<RendererOption> = {}): RendererOption => ({
  id: 'awww',
  hostProgram: AWWW_HOST_PROGRAM,
  installed: false,
  works: false,
  ...state,
})

describe('rendererSetup', () => {
  it('offers nothing for a renderer that works', () => {
    expect(rendererSetup(awww({ installed: true, works: true }))).toEqual({ kind: 'ready' })
  })

  it('offers Install for a missing renderer the app can install', () => {
    expect(rendererSetup(awww({ route }))).toEqual({
      kind: 'install',
      hostProgram: AWWW_HOST_PROGRAM,
      route,
    })
  })

  it('offers Reinstall for an installed renderer that does not start', () => {
    expect(rendererSetup(awww({ installed: true, broken: 'crashed', route }))).toMatchObject({
      kind: 'reinstall',
      route,
    })
  })

  it('offers Update for an installed renderer too old for the app', () => {
    expect(
      rendererSetup(awww({ installed: true, unusable: 'awww has no --namespace', route })),
    ).toEqual({ kind: 'reinstall', hostProgram: AWWW_HOST_PROGRAM, route, update: true })
  })

  it('shows the running install, ahead of anything else', () => {
    const install: HostProgramInstall = {
      kind: 'install',
      route,
      state: 'running',
      phase: 'downloading',
      output: [],
      startedAt: 1,
    }
    expect(rendererSetup(awww({ route, install }))).toEqual({
      kind: 'installing',
      hostProgram: AWWW_HOST_PROGRAM,
      install,
    })
  })

  it('links the docs where the app has no route, with the reason', () => {
    expect(rendererSetup(awww({ unsupported: 'No package for Ubuntu' }))).toEqual({
      kind: 'manual',
      hostProgram: AWWW_HOST_PROGRAM,
      reason: 'No package for Ubuntu',
    })
  })

  it('offers nothing where the renderer cannot run at all, even with a route', () => {
    expect(rendererSetup(awww({ route, blocked: 'GNOME has no layer shell' }))).toEqual({
      kind: 'blocked',
      reason: 'GNOME has no layer shell',
    })
  })
})

describe('rendererProblem', () => {
  it('is nothing for a renderer that works', () => {
    expect(rendererProblem(awww({ installed: true, works: true }))).toBeUndefined()
  })

  it('says why a version is too old for the app', () => {
    expect(rendererProblem(awww({ installed: true, unusable: 'awww has no --namespace' }))).toBe(
      'awww has no --namespace',
    )
  })

  it('says why it cannot draw: blocked, a failed install, broken, or missing', () => {
    expect(rendererProblem(awww({ blocked: 'Not Wayland' }))).toBe('Not Wayland')
    expect(
      rendererProblem(
        awww({
          install: {
            kind: 'install',
            route,
            state: 'failed',
            phase: 'installing',
            output: [],
            error: 'pacman exited with code 1',
            startedAt: 1,
          },
        }),
      ),
    ).toBe('pacman exited with code 1')
    expect(rendererProblem(awww({ installed: true, broken: 'crashed' }))).toBe(
      'awww does not start: crashed',
    )
    expect(rendererProblem(awww())).toBe('awww is not installed')
  })
})

// ── For any renderer state ────────────────────────────────────────────────

const anyInstallRoute = fc.record({
  method: fc.constantFrom('pacman', 'aur', 'nix'),
  tool: fc.constantFrom('pacman', 'paru', 'nix'),
  package: fc.constantFrom('awww', 'swaybg'),
  elevated: fc.boolean(),
}) as fc.Arbitrary<InstallRoute>

const anyRendererOption: fc.Arbitrary<RendererOption> = fc
  .record({
    id: fc.constantFrom('swaybg' as const, 'awww' as const),
    installed: fc.boolean(),
    broken: fc.option(fc.constant('it crashed (SIGSEGV)'), { nil: undefined }),
    unusable: fc.option(fc.constant('This version of awww cannot be used.'), { nil: undefined }),
    blocked: fc.option(fc.constant('GNOME has no layer shell.'), { nil: undefined }),
    route: fc.option(anyInstallRoute, { nil: undefined }),
    unsupported: fc.option(fc.constant('No package here.'), { nil: undefined }),
    install: fc.option(
      fc.record({
        kind: fc.constantFrom('install', 'reinstall'),
        route: anyInstallRoute,
        state: fc.constantFrom('running', 'failed', 'cancelled'),
        phase: fc.constantFrom('starting', 'building', 'installing'),
        output: fc.constant([]),
        error: fc.option(fc.constant('pacman exited with 1'), { nil: undefined }),
        startedAt: fc.nat(),
      }) as fc.Arbitrary<HostProgramInstall>,
      { nil: undefined },
    ),
  })
  .map(({ id, ...state }) => {
    const installed = state.installed
    const broken = installed ? state.broken : undefined
    const unusable = installed && !broken ? state.unusable : undefined
    return {
      ...state,
      id,
      hostProgram: id === 'awww' ? AWWW_HOST_PROGRAM : IMAGE_HOST_PROGRAM,
      broken,
      unusable,
      works: installed && !broken && !unusable && !state.blocked,
    }
  })

describe('a renderer in the picker', () => {
  it('offers the one action and names the one problem that follow from its state', () => {
    fc.assert(
      fc.property(anyRendererOption, (option) => {
        const { hostProgram, install } = option
        const setup = rendererSetup(option)
        // A running install shows first, even over a renderer that works or is blocked
        if (install?.state === 'running') {
          expect(setup).toEqual({ kind: 'installing', hostProgram, install })
        } else if (option.works) {
          expect(setup).toEqual({ kind: 'ready' })
        } else if (option.blocked) {
          expect(setup).toEqual({ kind: 'blocked', reason: option.blocked })
        } else if (option.route) {
          expect(setup).toEqual({
            kind: option.installed ? 'reinstall' : 'install',
            hostProgram,
            route: option.route,
            ...(option.unusable && { update: true }),
            ...(install && { last: install }),
          })
        } else {
          expect(setup).toEqual({ kind: 'manual', hostProgram, reason: option.unsupported })
        }

        expect(rendererProblem(option)).toBe(
          option.works
            ? undefined
            : (option.blocked ??
                (install?.state === 'failed' && install.error ? install.error : undefined) ??
                (option.broken
                  ? `${hostProgram.label} does not start: ${option.broken}`
                  : (option.unusable ?? `${hostProgram.label} is not installed`))),
        )
      }),
      params(300),
    )
  })
})
