import { describe, expect, it } from 'vite-plus/test'
import {
  AWWW_HOST_PROGRAM,
  IMAGE_HOST_PROGRAM,
  WALLPAPER_ENGINE_HOST_PROGRAM,
  type InstallRoute,
} from '@wallpaperx/contracts/provider'
import { providerHostPrograms, providerSnapshots, rendererHostPrograms } from './provider.utils'

describe('providerSnapshots', () => {
  const hostPrograms = new Map([['linux-wallpaperengine', { installed: true }]])

  it('lists every provider in order, and only the built ones have a status and count', () => {
    const snapshots = providerSnapshots({
      built: [{ id: 'steam', status: { state: 'ready' } }],
      wallpapers: [{ provider: 'steam' }, { provider: 'steam' }, { provider: 'local' }],
      hostPrograms,
    })

    expect(snapshots.map((snapshot) => snapshot.id)).toEqual([
      'steam',
      'wallhaven',
      'dharmx',
      'bjarneo',
      'local',
    ])
    expect(snapshots[0].built).toEqual({ status: { state: 'ready' }, wallpaperCount: 2 })
    expect(snapshots.slice(1).every((snapshot) => snapshot.built === undefined)).toBe(true)
  })

  it('gives each provider the host program of its kinds, not installed when the service has no answer', () => {
    const [steam, wallhaven] = providerSnapshots({ built: [], wallpapers: [], hostPrograms })

    expect(steam.hostPrograms).toEqual([
      { kind: 'wallpaper-engine', hostProgram: WALLPAPER_ENGINE_HOST_PROGRAM, installed: true },
    ])
    expect(wallhaven.hostPrograms).toEqual([
      { kind: 'image', hostProgram: IMAGE_HOST_PROGRAM, installed: false },
    ])
  })

  it('carries what the host program service says: broken, the route and the install', () => {
    const route: InstallRoute = {
      method: 'nix',
      tool: 'nix',
      package: 'linux-wallpaperengine',
      elevated: false,
    }
    const [steam] = providerSnapshots({
      built: [],
      wallpapers: [],
      hostPrograms: new Map([
        ['linux-wallpaperengine', { installed: true, broken: 'it crashed (SIGSEGV)', route }],
      ]),
    })
    expect(steam.hostPrograms[0]).toMatchObject({
      installed: true,
      broken: 'it crashed (SIGSEGV)',
      route,
    })
  })

  it('counts a host program the service did not answer for as missing', () => {
    const [steam] = providerSnapshots({ built: [], wallpapers: [], hostPrograms: new Map() })
    expect(steam.hostPrograms[0].installed).toBe(false)
  })
})

describe('hostPrograms', () => {
  it('lists the host program of every renderer, once each', () => {
    expect(rendererHostPrograms()).toEqual([
      WALLPAPER_ENGINE_HOST_PROGRAM,
      IMAGE_HOST_PROGRAM,
      AWWW_HOST_PROGRAM,
    ])
  })

  it('gives a provider the host programs of its kinds: swaybg for the image providers', () => {
    expect(providerHostPrograms('steam')).toEqual([WALLPAPER_ENGINE_HOST_PROGRAM])
    expect(providerHostPrograms('local')).toEqual([IMAGE_HOST_PROGRAM])
    expect(providerHostPrograms('wallhaven')).toEqual([IMAGE_HOST_PROGRAM])
    expect(providerHostPrograms('dharmx')).toEqual([IMAGE_HOST_PROGRAM])
    expect(providerHostPrograms('bjarneo')).toEqual([IMAGE_HOST_PROGRAM])
  })

  it('gives the image providers awww while it is the active image renderer, and Steam its own', () => {
    const active = [{ kind: 'image' as const, active: 'awww' as const }]
    expect(providerHostPrograms('local', active)).toEqual([AWWW_HOST_PROGRAM])
    expect(providerHostPrograms('dharmx', active)).toEqual([AWWW_HOST_PROGRAM])
    expect(providerHostPrograms('steam', active)).toEqual([WALLPAPER_ENGINE_HOST_PROGRAM])
  })
})
