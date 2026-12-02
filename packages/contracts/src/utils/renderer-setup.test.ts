import { describe, expect, it } from 'vite-plus/test'
import {
  AWWW_BACKEND,
  type BackendInstall,
  type InstallRoute,
  type RendererOption,
} from '../provider'
import { rendererProblem, rendererSetup } from './renderer-setup'

const route: InstallRoute = { method: 'pacman', tool: 'pacman', package: 'awww', elevated: true }
const awww = (state: Partial<RendererOption> = {}): RendererOption => ({
  id: 'awww',
  backend: AWWW_BACKEND,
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
      backend: AWWW_BACKEND,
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
    ).toEqual({ kind: 'reinstall', backend: AWWW_BACKEND, route, update: true })
  })

  it('shows the running install, ahead of anything else', () => {
    const install: BackendInstall = {
      kind: 'install',
      route,
      state: 'running',
      phase: 'downloading',
      output: [],
      startedAt: 1,
    }
    expect(rendererSetup(awww({ route, install }))).toEqual({
      kind: 'installing',
      backend: AWWW_BACKEND,
      install,
    })
  })

  it('links the docs where the app has no route, with the reason', () => {
    expect(rendererSetup(awww({ unsupported: 'No package for Ubuntu' }))).toEqual({
      kind: 'manual',
      backend: AWWW_BACKEND,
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
