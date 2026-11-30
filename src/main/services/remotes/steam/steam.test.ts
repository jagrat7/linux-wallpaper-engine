import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { WORKSHOP_RESOLUTION_OPTIONS } from '@wallpaperx/contracts/workshop'
import { encodeWorkshopCursor } from '../../../../shared/utils/workshop-cursor'
import { isRemoteUnavailableError } from '../remote.utils'
import { SteamRemote, type SteamWorkshopClient } from './steam'
import {
  buildSteamFilterCombinations,
  mapSteamItems,
  parseSteamResolution,
  toSteamResolutionTag,
} from './steam.utils'

type WorkshopApi = SteamWorkshopClient['workshop']

function makeFakeClient() {
  const workshop = {
    getAllItems: vi.fn<WorkshopApi['getAllItems']>(),
    subscribe: vi.fn<WorkshopApi['subscribe']>(async () => undefined),
    unsubscribe: vi.fn<WorkshopApi['unsubscribe']>(async () => undefined),
    download: vi.fn<WorkshopApi['download']>(() => true),
    downloadInfo: vi.fn<WorkshopApi['downloadInfo']>(() => null),
    state: vi.fn<WorkshopApi['state']>(() => 0),
  }
  const client: SteamWorkshopClient = { workshop }
  return { client, workshop }
}

const makeRawItem = (id: bigint, overrides: Partial<{ title: string; tags: string[] }> = {}) => ({
  publishedFileId: id,
  title: overrides.title ?? `Item ${id}`,
  description: '',
  owner: { steamId64: 76561198000000000n, steamId32: '0', accountId: 0 },
  tags: overrides.tags ?? ['Scene', 'Everyone', '1920 x 1080'],
  tagsTruncated: false,
  previewUrl: `https://example.com/${id}.jpg`,
  url: '',
  numUpvotes: 0,
  numDownvotes: 0,
  numChildren: 0,
  timeAddedToUserList: 0,
  timeCreated: 0,
  timeUpdated: 0,
  banned: false,
  acceptedForUse: true,
  visibility: 0,
  score: 0,
  statistics: {},
  metadata: '',
  fileSize: 0,
  previewFileSize: 0,
})

const makePageResult = (
  items: ReturnType<typeof makeRawItem>[],
  totalResults = items.length,
  returnedResults = items.length,
) => ({
  items,
  returnedResults,
  totalResults,
  wasCached: false,
})

const sorted = (combinations: string[][]) =>
  combinations.map((tags) => tags.toSorted()).toSorted((a, b) => a.join().localeCompare(b.join()))

const activeRemotes: SteamRemote[] = []
const track = (remote: SteamRemote) => {
  activeRemotes.push(remote)
  return remote
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  for (const remote of activeRemotes.splice(0)) remote.dispose()
  vi.useRealTimers()
})

describe('SteamRemote.browse', () => {
  it('queries Steam across filter combinations, maps RemoteItem with kind, and computes nextCursor', async () => {
    const { client, workshop } = makeFakeClient()
    workshop.getAllItems
      .mockResolvedValueOnce(makePageResult([makeRawItem(1n, { title: 'Rain' })], 100, 1))
      .mockResolvedValueOnce(makePageResult([makeRawItem(2n, { title: 'Neon' })], 100, 1))

    const remote = track(
      new SteamRemote({
        initClient: async () => client,
        isSteamRunning: async () => true,
        emitStatusChange: vi.fn(),
      }),
    )

    const page = await remote.browse({
      sort: 'trend',
      filters: {
        category: ['Anime'],
        tags: ['Nature', 'Cyberpunk'],
        ageRating: ['g'],
      },
    })

    expect(workshop.getAllItems).toHaveBeenCalledTimes(2)
    expect(page.items.map((item) => ({ id: item.id, kind: item.kind, title: item.title }))).toEqual(
      [
        { id: '1', kind: 'wallpaper-engine', title: 'Rain' },
        { id: '2', kind: 'wallpaper-engine', title: 'Neon' },
      ],
    )
    expect(page.nextCursor).toBe(encodeWorkshopCursor(2))
    expect(page.total).toBe(200)
    expect(page.pageSize).toBe(100)
  })

  it('omits nextCursor on a short final page and handles branches finishing on different pages', async () => {
    const { client, workshop } = makeFakeClient()
    const remote = track(
      new SteamRemote({
        initClient: async () => client,
        isSteamRunning: async () => true,
        emitStatusChange: vi.fn(),
      }),
    )

    // Short final page: 53 total items, page 2 returns the final 3 -> exhausted
    workshop.getAllItems.mockResolvedValueOnce(
      makePageResult([makeRawItem(51n), makeRawItem(52n), makeRawItem(53n)], 53, 3),
    )
    const finalPage = await remote.browse({ cursor: encodeWorkshopCursor(2) })
    expect(finalPage.nextCursor).toBeUndefined()
    expect(finalPage.pageSize).toBe(50)

    // Two branches: branch A finishes on page 1 (20 total), branch B has 80 total
    workshop.getAllItems
      .mockResolvedValueOnce(makePageResult([makeRawItem(1n)], 20, 20))
      .mockResolvedValueOnce(makePageResult([makeRawItem(2n)], 80, 50))
    const page1 = await remote.browse({ filters: { tags: ['Nature', 'Anime'] } })
    expect(page1.nextCursor).toBe(encodeWorkshopCursor(2))

    workshop.getAllItems
      .mockResolvedValueOnce(makePageResult([], 20, 0))
      .mockResolvedValueOnce(makePageResult([makeRawItem(3n)], 80, 30))
    const page2 = await remote.browse({
      filters: { tags: ['Nature', 'Anime'] },
      cursor: page1.nextCursor,
    })
    expect(page2.nextCursor).toBeUndefined()
  })

  it('respects limit for one-shot previews and omits nextCursor so pages are never skipped', async () => {
    const { client, workshop } = makeFakeClient()
    workshop.getAllItems.mockResolvedValueOnce(
      makePageResult([makeRawItem(1n), makeRawItem(2n), makeRawItem(3n)], 120, 50),
    )

    const remote = track(
      new SteamRemote({
        initClient: async () => client,
        isSteamRunning: async () => true,
        emitStatusChange: vi.fn(),
      }),
    )

    const page = await remote.browse({ sort: 'date', limit: 2 })

    expect(page.items).toHaveLength(2)
    expect(page.items.map((item) => item.id)).toEqual(['1', '2'])
    expect(page.nextCursor).toBeUndefined()
  })

  it('rejects with RemoteUnavailableError when Steam cannot be reached, then recovers when Steam starts', async () => {
    const { client, workshop } = makeFakeClient()
    workshop.getAllItems.mockResolvedValue(makePageResult([makeRawItem(42n)]))

    let steamRunning = false
    const emitStatusChange = vi.fn()
    const initClient = vi.fn(async () => {
      if (!steamRunning) throw new Error('Steam is not running')
      return client
    })

    const remote = track(
      new SteamRemote({
        initClient,
        isSteamRunning: async () => steamRunning,
        emitStatusChange,
        reconnectIntervalMs: 1000,
      }),
    )

    let caught: unknown
    try {
      await remote.browse({})
    } catch (error) {
      caught = error
    }

    expect(isRemoteUnavailableError(caught)).toBe(true)
    expect(remote.status()).toEqual({
      state: 'unavailable',
      message: 'Start Steam app to browse Workshop items.',
      downloads: [],
    })
    expect(emitStatusChange).toHaveBeenCalledTimes(1)

    // Steam launches: reconnect poller detects it, connects, and announces status change
    steamRunning = true
    await vi.advanceTimersByTimeAsync(1000)

    expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
    expect(emitStatusChange).toHaveBeenCalledTimes(2)

    const page = await remote.browse({})
    expect(page.items.map((item) => item.id)).toEqual(['42'])
  })

  it('detects Steam exiting after connect without a browse call and never re-initializes steamworks', async () => {
    const { client } = makeFakeClient()
    let steamRunning = true
    const emitStatusChange = vi.fn()
    const initClient = vi.fn(async () => client)

    const remote = track(
      new SteamRemote({
        initClient,
        isSteamRunning: async () => steamRunning,
        emitStatusChange,
        reconnectIntervalMs: 1000,
      }),
    )

    // Trigger initial status check and let connection settle
    expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
    await vi.advanceTimersByTimeAsync(0)
    expect(initClient).toHaveBeenCalledTimes(1)

    // Steam exits without any browse call: liveness poll marks unavailable and emits status change
    steamRunning = false
    await vi.advanceTimersByTimeAsync(1000)

    expect(remote.status().state).toBe('unavailable')
    expect(emitStatusChange).toHaveBeenCalledTimes(1)

    // Even if Steam starts again later, we never invoke a second native init in the same process
    steamRunning = true
    await vi.advanceTimersByTimeAsync(3000)
    expect(initClient).toHaveBeenCalledTimes(1)
  })
})

describe('SteamRemote.mutate and download progress', () => {
  it('subscribes, polls Steam download progress, emits status updates, and clears on installed state', async () => {
    const { client, workshop } = makeFakeClient()
    const emitStatusChange = vi.fn()

    let phase: 'starting' | 'downloading' | 'installed' = 'starting'
    workshop.downloadInfo.mockImplementation(() =>
      phase === 'downloading' ? { current: 500n, total: 1000n } : null,
    )
    workshop.state.mockImplementation(() => {
      if (phase === 'downloading') return 1 | 16
      if (phase === 'installed') return 1 | 4
      return 1 | 32
    })

    const remote = track(
      new SteamRemote({
        initClient: async () => client,
        isSteamRunning: async () => true,
        emitStatusChange,
        downloadPollIntervalMs: 500,
      }),
    )

    const result = await remote.mutate({ kind: 'download', id: '123' })
    expect(result).toEqual({ success: true })
    expect(workshop.subscribe).toHaveBeenCalledWith(123n)
    expect(workshop.download).toHaveBeenCalledWith(123n, true)
    expect(remote.status()).toEqual({
      state: 'ready',
      downloads: [{ id: '123', current: 0, total: 0 }],
    })
    expect(emitStatusChange).toHaveBeenCalledTimes(1)

    phase = 'downloading'
    await vi.advanceTimersByTimeAsync(500)
    expect(remote.status().downloads).toEqual([{ id: '123', current: 500, total: 1000 }])
    expect(emitStatusChange).toHaveBeenCalledTimes(2)

    // No extra emit when bytes have not moved
    await vi.advanceTimersByTimeAsync(500)
    expect(emitStatusChange).toHaveBeenCalledTimes(2)

    phase = 'installed'
    await vi.advanceTimersByTimeAsync(500)
    expect(remote.status().downloads).toEqual([])
    expect(emitStatusChange).toHaveBeenCalledTimes(3)
  })

  it('unsubscribes and clears an active download entry', async () => {
    const { client, workshop } = makeFakeClient()
    const emitStatusChange = vi.fn()
    const remote = track(
      new SteamRemote({
        initClient: async () => client,
        isSteamRunning: async () => true,
        emitStatusChange,
      }),
    )

    await remote.mutate({ kind: 'download', id: '321' })
    const removeResult = await remote.mutate({ kind: 'remove', id: '321' })

    expect(removeResult).toEqual({ success: true })
    expect(workshop.unsubscribe).toHaveBeenCalledWith(321n)
    expect(remote.status().downloads).toEqual([])
  })

  it('rejects non-numeric workshop ids and reports unavailable Steam as MutationResult', async () => {
    const remote = track(
      new SteamRemote({
        initClient: async () => {
          throw new Error('no steam')
        },
        isSteamRunning: async () => false,
        emitStatusChange: vi.fn(),
      }),
    )

    expect(await remote.mutate({ kind: 'remove', id: 'not-a-number' })).toEqual({
      success: false,
      error: 'Invalid Steam Workshop item id',
    })

    expect(await remote.mutate({ kind: 'remove', id: '12345' })).toEqual({
      success: false,
      error: 'Start Steam app to browse Workshop items.',
    })
  })
})

describe('Steam remote filter and item helpers', () => {
  it('combines multi-select filter axes with required category tags', () => {
    const combinations = buildSteamFilterCombinations({
      category: ['Wallpaper'],
      type: ['scene'],
      ageRating: ['g', 'pg13'],
      tags: ['Nature'],
      resolution: ['3840x2160', 'Dynamic resolution'],
    })

    expect(sorted(combinations)).toEqual(
      sorted([
        ['Wallpaper', 'Nature', 'Scene', 'Everyone', '3840 x 2160'],
        ['Wallpaper', 'Nature', 'Scene', 'Everyone', 'Dynamic resolution'],
        ['Wallpaper', 'Nature', 'Scene', 'Questionable', '3840 x 2160'],
        ['Wallpaper', 'Nature', 'Scene', 'Questionable', 'Dynamic resolution'],
      ]),
    )
  })

  it('converts every Steam resolution option cleanly and parses tags onto RemoteItem', () => {
    for (const option of WORKSHOP_RESOLUTION_OPTIONS) {
      expect(toSteamResolutionTag(option.value)).toBe(option.label)
    }

    expect(parseSteamResolution(['Wallpaper', 'Scene', '3840 x 2160'])).toEqual({
      width: 3840,
      height: 2160,
      label: '3840 x 2160',
    })
    expect(parseSteamResolution(['Dynamic resolution'])).toEqual({
      width: 0,
      height: 0,
      label: 'Dynamic resolution',
    })

    const [item] = mapSteamItems([makeRawItem(7n, { tags: ['Scene', '2560 x 1440'] })])
    expect(item.kind).toBe('wallpaper-engine')
    expect(item.resolution).toEqual({ width: 2560, height: 1440, label: '2560 x 1440' })
  })
})
