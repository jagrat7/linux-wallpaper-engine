import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { WALLHAVEN_CACHE_TTL_MS, WALLHAVEN_META_FOLDER } from '@wallpaperx/contracts/wallhaven'
import { encodeWorkshopCursor } from '../../../../shared/utils/workshop-cursor'
import { isRemoteUnavailableError } from '../remote.utils'
import { WallhavenRemote } from './wallhaven'
import info from './fixtures/info.json'
import searchNature from './fixtures/search-nature.json'
import searchToplist from './fixtures/search-toplist.json'

// Answers recorded from the public API on 2026-11-30; the tests never touch the network
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

const IMAGE = new Uint8Array(4096).fill(7)

function setup(route: (url: URL) => Response | Promise<Response>) {
  let now = 1_000_000
  const calls: URL[] = []
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    calls.push(url)
    return route(url)
  })
  const emitStatusChange = vi.fn()
  const sleep = vi.fn(async (ms: number) => {
    now += ms
  })
  return {
    calls,
    emitStatusChange,
    sleep,
    advance: (ms: number) => {
      now += ms
    },
    deps: { fetch, emitStatusChange, sleep, now: () => now },
  }
}

describe('WallhavenRemote', () => {
  let folder: string
  let remote: WallhavenRemote | undefined

  beforeEach(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wallhaven-'))
  })

  afterEach(async () => {
    remote?.dispose()
    await fs.rm(folder, { recursive: true, force: true })
  })

  it('searches SFW wallpapers with the picked filters, pages, and reuses the answer', async () => {
    const t = setup(() => json(searchNature))
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    const query = {
      search: 'nature',
      sort: 'relevance',
      filters: {
        category: ['general'],
        resolution: ['1920x1080'],
        ratio: ['16x9'],
        // Left behind by Steam's controls: never sent
        ageRating: ['g'],
      },
      cursor: encodeWorkshopCursor(2),
    }
    const page = await remote.browse(query)
    await remote.browse(query)

    expect(t.calls).toHaveLength(1)
    const params = Object.fromEntries(t.calls[0].searchParams)
    expect(params).toEqual({
      q: 'nature',
      categories: '100',
      purity: '100',
      sorting: 'relevance',
      order: 'desc',
      atleast: '1920x1080',
      ratios: '16x9',
      page: '2',
    })
    expect(page.total).toBe(searchNature.meta.total)
    expect(page.pageSize).toBe(24)
    expect(page.nextCursor).toBe(encodeWorkshopCursor(2))
    expect(page.items[0]).toEqual({
      id: 'g7lzv7',
      kind: 'image',
      type: 'image',
      title: 'Wallhaven g7lzv7',
      author: 'Wallhaven',
      ageRating: 'g',
      resolution: { width: 3840, height: 2160, label: '3840 x 2160' },
      tags: ['General'],
      previewUrl: searchNature.data[0].thumbs.large,
    })
  })

  it('cuts a home section to its limit, with no next page, and asks again once the cache expires', async () => {
    const t = setup(() => json(searchToplist))
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    const section = await remote.browse({ sort: 'toplist', limit: 2 })
    expect(section.items).toHaveLength(2)
    expect(section.nextCursor).toBeUndefined()
    expect(t.calls[0].searchParams.get('topRange')).toBe('1M')

    t.advance(WALLHAVEN_CACHE_TTL_MS)
    await remote.browse({ sort: 'toplist', limit: 2 })
    expect(t.calls).toHaveLength(2)
  })

  it('backs off on 429 and retries, as Retry-After says', async () => {
    let refusals = 2
    const t = setup(() =>
      refusals-- > 0 ? json({}, 429, { 'retry-after': '5' }) : json(searchToplist),
    )
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    const page = await remote.browse({})

    expect(page.items).toHaveLength(4)
    expect(t.calls).toHaveLength(3)
    expect(t.sleep).toHaveBeenCalledWith(5000)
    expect(remote.status().state).toBe('ready')
  })

  it('keeps under 45 calls a minute by waiting for the oldest to age out', async () => {
    const t = setup(() => json(searchToplist))
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    for (let page = 1; page <= 46; page += 1) {
      await remote.browse({ cursor: encodeWorkshopCursor(page) })
    }

    expect(t.calls).toHaveLength(46)
    expect(t.sleep).toHaveBeenCalledTimes(1)
    expect(t.sleep).toHaveBeenCalledWith(60_000)
  })

  it('says Wallhaven cannot be reached, refuses while that lasts, then tries again', async () => {
    let online = false
    const t = setup(() => {
      if (!online) throw new TypeError('fetch failed')
      return json(searchToplist)
    })
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    const failed = await remote.browse({}).catch((error: unknown) => error)
    expect(isRemoteUnavailableError(failed)).toBe(true)
    expect(remote.status()).toEqual({
      state: 'unavailable',
      message: "Wallhaven can't be reached. Check your internet connection.",
      downloads: [],
    })
    expect(t.emitStatusChange).toHaveBeenCalled()

    online = true
    await expect(remote.browse({})).rejects.toThrow("can't be reached")
    expect(t.calls).toHaveLength(1)

    t.advance(30_000)
    expect(remote.status().state).toBe('ready')
    await expect(remote.browse({})).resolves.toMatchObject({ total: searchToplist.meta.total })
  })

  it('gives up for a minute when Wallhaven keeps answering 429', async () => {
    const t = setup(() => json({}, 429))
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    await expect(remote.browse({})).rejects.toThrow('limiting requests')
    expect(t.calls).toHaveLength(4)
    expect(remote.status()).toMatchObject({ state: 'unavailable' })
    t.advance(60_000)
    expect(remote.status().state).toBe('ready')
  })

  it('downloads the image beside its details, showing progress, and deletes both on remove', async () => {
    const held = Promise.withResolvers<void>()
    const t = setup(async (url) => {
      if (url.pathname === '/api/v1/w/9oe8yd') return json(info)
      if (url.hostname === 'w.wallhaven.cc') {
        await held.promise
        return new Response(IMAGE, { headers: { 'content-length': String(IMAGE.byteLength) } })
      }
      return json({}, 404)
    })
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    const download = remote.mutate({ kind: 'download', id: '9oe8yd' })
    await vi.waitFor(() =>
      expect(remote?.status().downloads).toEqual([{ id: '9oe8yd', current: 0, total: 0 }]),
    )
    // Nothing the provider would list lands before the image is whole
    expect(await fs.readdir(folder)).toEqual([WALLHAVEN_META_FOLDER])

    held.resolve()
    await expect(download).resolves.toEqual({ success: true })
    expect(remote.status().downloads).toEqual([])
    expect((await fs.readdir(folder)).toSorted()).toEqual([
      WALLHAVEN_META_FOLDER,
      'wallhaven-9oe8yd.jpg',
    ])
    expect(await fs.readFile(path.join(folder, 'wallhaven-9oe8yd.jpg'))).toEqual(Buffer.from(IMAGE))
    const meta: unknown = JSON.parse(
      await fs.readFile(path.join(folder, WALLHAVEN_META_FOLDER, '9oe8yd.json'), 'utf-8'),
    )
    expect(meta).toEqual({
      id: '9oe8yd',
      url: 'https://wallhaven.cc/w/9oe8yd',
      uploader: 'jrmnt',
      category: 'general',
      purity: 'sfw',
      width: 3840,
      height: 1634,
      tags: info.data.tags.map((tag) => tag.name),
      source: 'https://www.artstation.com/l-pinto',
    })

    await expect(remote.mutate({ kind: 'remove', id: '9oe8yd' })).resolves.toEqual({
      success: true,
    })
    expect(await fs.readdir(folder)).toEqual([WALLHAVEN_META_FOLDER])
    expect(await fs.readdir(path.join(folder, WALLHAVEN_META_FOLDER))).toEqual([])
  })

  it('says why a download failed and leaves nothing behind', async () => {
    const t = setup((url) =>
      url.pathname.startsWith('/api/v1/w/') ? json(info) : new Response(null, { status: 503 }),
    )
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    await expect(remote.mutate({ kind: 'download', id: '9oe8yd' })).resolves.toEqual({
      success: false,
      error: 'Downloading from Wallhaven failed: The image answered HTTP 503',
    })
    expect(await fs.readdir(folder)).toEqual([WALLHAVEN_META_FOLDER])
    expect(remote.status().downloads).toEqual([])
  })

  it('refuses an id that is not a Wallhaven id', async () => {
    const t = setup(() => json({}))
    remote = new WallhavenRemote({ ...t.deps, folder: () => folder })

    await expect(remote.mutate({ kind: 'download', id: '../etc' })).resolves.toEqual({
      success: false,
      error: 'Invalid Wallhaven wallpaper id',
    })
    expect(t.calls).toHaveLength(0)
  })
})
