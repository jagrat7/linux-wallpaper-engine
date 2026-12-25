import { describe, expect, it } from 'vite-plus/test'
import {
  AWWW_BACKEND,
  IMAGE_BACKEND,
  WALLPAPER_ENGINE_BACKEND,
  type InstallRoute,
} from '@wallpaperx/contracts/provider'
import { providerBackends, providerSnapshots, rendererBackends } from './provider.utils'

describe('providerSnapshots', () => {
  const backends = new Map([['linux-wallpaperengine', { installed: true }]])

  it('lists every provider in order, and only the built ones have a status and count', () => {
    const snapshots = providerSnapshots({
      built: [{ id: 'steam', status: { state: 'ready' } }],
      wallpapers: [{ provider: 'steam' }, { provider: 'steam' }, { provider: 'local' }],
      backends,
    })

    expect(snapshots.map((snapshot) => snapshot.id)).toEqual([
      'steam',
      'wallhaven',
      'dharmx',
      'bjarneo',
      'local',
      'theme',
    ])
    expect(snapshots[0].built).toEqual({ status: { state: 'ready' }, wallpaperCount: 2 })
    expect(snapshots.slice(1).every((snapshot) => snapshot.built === undefined)).toBe(true)
  })

  it('gives each provider the backend of its kinds, not installed when the service has no answer', () => {
    const [steam, wallhaven] = providerSnapshots({ built: [], wallpapers: [], backends })

    expect(steam.backends).toEqual([
      { kind: 'wallpaper-engine', backend: WALLPAPER_ENGINE_BACKEND, installed: true },
    ])
    expect(wallhaven.backends).toEqual([
      { kind: 'image', backend: IMAGE_BACKEND, installed: false },
    ])
  })

  it('carries what the backend service says: broken, the route and the install', () => {
    const route: InstallRoute = {
      method: 'nix',
      tool: 'nix',
      package: 'linux-wallpaperengine',
      elevated: false,
    }
    const [steam] = providerSnapshots({
      built: [],
      wallpapers: [],
      backends: new Map([
        ['linux-wallpaperengine', { installed: true, broken: 'it crashed (SIGSEGV)', route }],
      ]),
    })
    expect(steam.backends[0]).toMatchObject({
      installed: true,
      broken: 'it crashed (SIGSEGV)',
      route,
    })
  })

  it('counts a backend the service did not answer for as missing', () => {
    const [steam] = providerSnapshots({ built: [], wallpapers: [], backends: new Map() })
    expect(steam.backends[0].installed).toBe(false)
  })
})

describe('backends', () => {
  it('lists the backend of every renderer, once each', () => {
    expect(rendererBackends()).toEqual([WALLPAPER_ENGINE_BACKEND, IMAGE_BACKEND, AWWW_BACKEND])
  })

  it('gives a provider the backends of its kinds: swaybg for the image providers', () => {
    expect(providerBackends('steam')).toEqual([WALLPAPER_ENGINE_BACKEND])
    expect(providerBackends('local')).toEqual([IMAGE_BACKEND])
    expect(providerBackends('wallhaven')).toEqual([IMAGE_BACKEND])
    expect(providerBackends('dharmx')).toEqual([IMAGE_BACKEND])
    expect(providerBackends('bjarneo')).toEqual([IMAGE_BACKEND])
  })

  it('gives the image providers awww while it is the active image renderer, and Steam its own', () => {
    const active = [{ kind: 'image' as const, active: 'awww' as const }]
    expect(providerBackends('local', active)).toEqual([AWWW_BACKEND])
    expect(providerBackends('dharmx', active)).toEqual([AWWW_BACKEND])
    expect(providerBackends('steam', active)).toEqual([WALLPAPER_ENGINE_BACKEND])
  })
})
