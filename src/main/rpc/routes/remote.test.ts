import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { RemoteControls, RemotePage, RemoteStatus } from '@wallpaperx/contracts/remote'
import { RemoteUnavailable } from '../../../shared/rpc/schema'
import { RemoteRpcs } from '../../../shared/rpc/remote'
import { inProcessCaller } from '../client'

const { mockSteamRemote } = vi.hoisted(() => ({
  mockSteamRemote: {
    id: 'steam' as const,
    controls: {
      sorts: [{ label: 'Trending', value: 'trend' }],
      filters: [{ key: 'ageRating', label: 'Age rating', options: [{ label: 'G', value: 'g' }] }],
      sections: [{ id: 'trending', title: 'Trending', query: { sort: 'trend' } }],
    } satisfies RemoteControls,
    status: vi.fn<() => RemoteStatus>(),
    browse: vi.fn<() => Promise<RemotePage>>(),
    mutate: vi.fn(),
  },
}))

vi.mock('../../services/remotes/remote', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/remotes/remote')>()
  return {
    ...actual,
    REMOTES: [mockSteamRemote],
    remoteFor: (id: string) => (id === 'steam' ? mockSteamRemote : undefined),
  }
})

import { RemoteUnavailableError } from '../../services/remotes/remote'
import { RemoteHandlers } from './remote'

const call = inProcessCaller(RemoteRpcs, RemoteHandlers)

beforeEach(() => {
  vi.clearAllMocks()
  mockSteamRemote.status.mockReturnValue({ state: 'ready', downloads: [] })
  mockSteamRemote.browse.mockResolvedValue({ items: [], total: 0, pageSize: 1 })
  mockSteamRemote.mutate.mockResolvedValue({ success: true })
})

describe('RemoteHandlers', () => {
  it('lists built remotes and reads controls and status by id', async () => {
    expect(await call('remote.list')).toEqual(['steam'])
    expect(await call('remote.controls', { remote: 'steam' })).toEqual(mockSteamRemote.controls)
    expect(await call('remote.status', { remote: 'steam' })).toEqual({
      state: 'ready',
      downloads: [],
    })
  })

  it('forwards browse and mutate to the named remote', async () => {
    const query = { search: 'rain', sort: 'trend', filters: { ageRating: ['g'] }, limit: 12 }
    await call('remote.browse', { remote: 'steam', query })
    expect(mockSteamRemote.browse).toHaveBeenCalledWith(query)

    const action = { kind: 'download' as const, id: '12345' }
    expect(await call('remote.mutate', { remote: 'steam', action })).toEqual({ success: true })
    expect(mockSteamRemote.mutate).toHaveBeenCalledWith(action)
  })

  it('fails with RemoteUnavailable for unbuilt remotes or connection failures', async () => {
    await expect(call('remote.status', { remote: 'wallhaven' })).rejects.toBeInstanceOf(
      RemoteUnavailable,
    )

    mockSteamRemote.browse.mockRejectedValueOnce(new RemoteUnavailableError('Start Steam app'))
    await expect(call('remote.browse', { remote: 'steam', query: {} })).rejects.toMatchObject({
      _tag: 'RemoteUnavailable',
      message: 'Start Steam app',
    })
  })
})
