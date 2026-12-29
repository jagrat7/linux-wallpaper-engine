import { describe, expect, it } from 'vite-plus/test'
import { providerSnapshots } from './provider.utils'

describe('providerSnapshots', () => {
  it('lists every provider in order, and only the built ones have a status and count', () => {
    const snapshots = providerSnapshots({
      built: [{ id: 'steam', status: { state: 'ready' } }],
      wallpapers: [{ provider: 'steam' }, { provider: 'steam' }, { provider: 'local' }],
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
})
