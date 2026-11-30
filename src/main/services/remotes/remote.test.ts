import { describe, expect, it, vi } from 'vite-plus/test'

vi.mock('../playlists/playlist', () => ({
  playlistService: { resolveSteamLibraryPaths: vi.fn(async () => []) },
}))

import { PROVIDERS } from '../providers/provider'
import { remoteFor, REMOTES } from './remote'

describe('remotes', () => {
  it('matches every provider descriptor hasRemote flag against remoteFor (ADR 0004)', () => {
    for (const provider of PROVIDERS) {
      if (provider.descriptor.id === 'local') {
        expect(provider.descriptor.hasRemote).toBe(false)
        continue
      }

      const found = remoteFor(provider.descriptor.id)
      expect(provider.descriptor.hasRemote).toBe(found !== undefined)
    }
  })

  it('finds the Steam remote and returns undefined for unbuilt remotes', () => {
    expect(remoteFor('steam')?.id).toBe('steam')
    expect(remoteFor('wallhaven')).toBeUndefined()
    expect(remoteFor('git')).toBeUndefined()
    expect(REMOTES.map((remote) => remote.id)).toEqual(['steam'])
  })
})
