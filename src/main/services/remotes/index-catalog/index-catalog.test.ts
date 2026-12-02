import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { INDEX_CATALOG_PAGE_SIZE } from '@wallpaperx/contracts/index-catalog'
import { isRemoteUnavailableError } from '../remote.utils'
import { BjarneoRemote } from './bjarneo/bjarneo'
import { DharmxRemote } from './dharmx/dharmx'
import type { IndexCatalogDeps } from './index-catalog.types'
import { encodeCursor } from './index-catalog.utils'

const fixture = (folder: string, name: string): Promise<string> =>
  fs.readFile(path.join(__dirname, folder, 'fixtures', name), 'utf8')

const DHARMX_INDEX = 'https://raw.githubusercontent.com/dharmx/walls/main/docs/manifest.json'
const BJARNEO_INDEX = 'https://raw.githubusercontent.com/bjarneo/wallpapers/main/wallpapers.json'
const IMAGE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])

type Route = (init: RequestInit | undefined) => Response | Promise<Response>

/** A fetch that answers from `routes` by URL, 404 otherwise, and records each call. */
function fakeFetch(routes: Record<string, Route>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    const route = routes[url]
    return route ? route(init) : new Response('Not Found', { status: 404 })
  })
  return { fetch, calls }
}

const json =
  (body: string, etag = '"v1"'): Route =>
  (init) => {
    const sent = new Headers(init?.headers).get('If-None-Match')
    return sent === etag
      ? new Response(null, { status: 304 })
      : new Response(body, { headers: { etag, 'content-type': 'application/json' } })
  }

let tmp: string
let now: number
let emitStatusChange: ReturnType<typeof vi.fn<() => void>>
let emitControlsChange: ReturnType<typeof vi.fn<() => void>>
let routes: Record<string, Route>

function depsFor(id: string): { deps: Partial<IndexCatalogDeps> } & ReturnType<typeof fakeFetch> {
  const fake = fakeFetch(routes)
  return {
    ...fake,
    deps: {
      fetch: fake.fetch,
      folder: async () => path.join(tmp, 'downloads', id),
      indexFolder: async () => path.join(tmp, 'catalog-indexes'),
      emitStatusChange,
      emitControlsChange,
      now: () => now,
    },
  }
}

function makeDharmx() {
  const { deps, ...fake } = depsFor('dharmx')
  return { remote: new DharmxRemote(deps), ...fake }
}

function makeBjarneo() {
  const { deps, ...fake } = depsFor('bjarneo')
  return { remote: new BjarneoRemote(deps), ...fake }
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'index-catalog-remote-'))
  now = 1_000_000
  emitStatusChange = vi.fn<() => void>()
  emitControlsChange = vi.fn<() => void>()
  routes = {
    [DHARMX_INDEX]: json(await fixture('dharmx', 'manifest.json')),
    [BJARNEO_INDEX]: json(await fixture('bjarneo', 'wallpapers.json')),
  }
})

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('IndexCatalogRemote browse', () => {
  it('pages its own catalog by offset, and reads page numbers too', async () => {
    const { remote, calls } = makeDharmx()
    expect(remote.id).toBe('dharmx')
    const first = await remote.browse({})
    expect(first.total).toBe(6)
    expect(first.pageSize).toBe(INDEX_CATALOG_PAGE_SIZE)
    expect(first.nextCursor).toBeUndefined()
    expect(first.items.every((item) => item.author === 'dharmx')).toBe(true)
    expect(calls.map((call) => call.url)).toEqual([DHARMX_INDEX])

    const later = await remote.browse({ cursor: encodeCursor(4) })
    expect(later.items.map((item) => item.id)).toEqual(first.items.slice(4).map((item) => item.id))
    const second = await remote.browse({ cursor: btoa(JSON.stringify({ p: 2 })) })
    expect(second.items).toEqual([])
  })

  it('searches and filters locally, and a limit answers a preview', async () => {
    const { remote, calls } = makeBjarneo()
    const found = await remote.browse({ search: 'statue', filters: { tone: ['light'] } })
    expect(found.items.map((item) => item.title)).toEqual([
      'A Statue of a Woman with Wings and a Plant',
    ])

    const preview = await remote.browse({ limit: 2 })
    expect(preview.items).toHaveLength(2)
    expect(preview.nextCursor).toBeUndefined()
    // The index was fetched once; the second browse read it from memory
    expect(calls.map((call) => call.url)).toEqual([BJARNEO_INDEX])
  })

  it('saves the index, and checks it with its ETag once it is old', async () => {
    const first = makeDharmx()
    await first.remote.browse({})
    const saved = JSON.parse(
      await fs.readFile(path.join(tmp, 'catalog-indexes', 'dharmx.json'), 'utf8'),
    )
    expect(saved).toMatchObject({ index: 'docs/manifest.json', etag: '"v1"' })

    // A new launch reads the saved copy without asking GitHub
    const relaunch = makeDharmx()
    await relaunch.remote.browse({})
    expect(relaunch.calls).toEqual([])

    now += 60 * 60 * 1000
    await relaunch.remote.browse({})
    expect(
      relaunch.calls.map((call) => new Headers(call.init?.headers).get('If-None-Match')),
    ).toEqual(['"v1"'])
    expect((await relaunch.remote.browse({})).total).toBe(6)
  })

  it('uses the saved index when the check fails', async () => {
    await makeDharmx().remote.browse({})
    routes[DHARMX_INDEX] = () => new Response('gone', { status: 404 })
    now += 60 * 60 * 1000
    const { remote } = makeDharmx()
    expect((await remote.browse({})).total).toBe(6)
    expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
  })

  it('is unavailable when its index cannot be read', async () => {
    routes[BJARNEO_INDEX] = () => new Response('{"not":"an index"}')
    const { remote } = makeBjarneo()
    const error = await remote.browse({}).catch((caught: unknown) => caught)
    expect(isRemoteUnavailableError(error)).toBe(true)
    expect(remote.status()).toEqual({
      state: 'unavailable',
      message: "bjarneo's wallpaper list has no images the app can read.",
      downloads: [],
    })

    routes[BJARNEO_INDEX] = json(await fixture('bjarneo', 'wallpapers.json'))
    expect((await remote.browse({})).total).toBe(6)
    expect(remote.status().state).toBe('ready')
  })

  it('is unavailable while it cannot be reached, then tries again', async () => {
    routes[DHARMX_INDEX] = () => Promise.reject(new TypeError('fetch failed'))
    const { remote } = makeDharmx()

    const error = await remote.browse({}).catch((caught: unknown) => caught)
    expect(isRemoteUnavailableError(error)).toBe(true)
    expect(remote.status()).toMatchObject({
      state: 'unavailable',
      message: "dharmx can't be reached. Check your internet connection.",
    })
    expect(emitStatusChange).toHaveBeenCalled()

    now += 31_000
    expect(remote.status().state).toBe('ready')
    remote.dispose()
  })

  it('offers controls from the index once it loads', async () => {
    const { remote } = makeBjarneo()
    expect(remote.controls.sections.map((section) => section.id)).toEqual(['all'])
    await vi.waitFor(() => expect(emitControlsChange).toHaveBeenCalledTimes(1))
    expect(remote.controls.filters.map((field) => field.key)).toEqual([
      'category',
      'tone',
      'color',
      'resolution',
    ])
    expect(remote.controls.sections.length).toBeGreaterThan(1)
  })
})

const ID = 'anime/a_beach_with_a_bridge_and_trees.jpg'
const IMAGE_URL = `https://raw.githubusercontent.com/dharmx/walls/main/${ID}`
const image = () => path.join(tmp, 'downloads', 'dharmx', ID)
const meta = () => path.join(tmp, 'downloads', 'dharmx', '.meta', `${ID}.json`)

describe('IndexCatalogRemote mutate', () => {
  beforeEach(() => {
    routes[IMAGE_URL] = () =>
      new Response(IMAGE_BYTES, { headers: { 'content-length': String(IMAGE_BYTES.length) } })
  })

  it('downloads one file into the folder, with what the index says beside it', async () => {
    const { remote, calls } = makeDharmx()
    await remote.browse({})
    expect(await remote.mutate({ kind: 'download', id: ID })).toEqual({ success: true })
    expect(new Uint8Array(await fs.readFile(image()))).toEqual(IMAGE_BYTES)
    expect(JSON.parse(await fs.readFile(meta(), 'utf8'))).toEqual({
      title: 'A beach with a bridge and trees',
      category: 'anime',
      tags: ['anime'],
      width: 1920,
      height: 1080,
    })
    expect(calls.at(-1)?.url).toBe(IMAGE_URL)
    expect(remote.status().downloads).toEqual([])
    // No part file is left
    expect(await fs.readdir(path.dirname(image()))).toEqual(['a_beach_with_a_bridge_and_trees.jpg'])

    // Downloading it again changes nothing
    expect(await remote.mutate({ kind: 'download', id: ID })).toEqual({ success: true })
    expect(calls.filter((call) => call.url === IMAGE_URL)).toHaveLength(1)
  })

  it('removes a download and what was saved beside it', async () => {
    const { remote } = makeDharmx()
    await remote.mutate({ kind: 'download', id: ID })
    expect(await remote.mutate({ kind: 'remove', id: ID })).toEqual({ success: true })
    await expect(fs.stat(image())).rejects.toThrow()
    await expect(fs.stat(meta())).rejects.toThrow()
    expect(await remote.mutate({ kind: 'remove', id: ID })).toEqual({
      success: false,
      error: 'This wallpaper is not downloaded',
    })
  })

  it('refuses unsafe paths and files that are not images', async () => {
    const { remote, calls } = makeDharmx()
    for (const id of ['../../x.jpg', '/etc/x.jpg', 'animated/a.mp4']) {
      expect(await remote.mutate({ kind: 'download', id })).toEqual({
        success: false,
        error: "Not an image in dharmx's catalog",
      })
    }
    expect(calls).toEqual([])
  })

  it('reports a failed download and leaves nothing behind', async () => {
    routes[IMAGE_URL] = () => new Response('gone', { status: 404 })
    const { remote } = makeDharmx()
    expect(await remote.mutate({ kind: 'download', id: ID })).toEqual({
      success: false,
      error: 'The image answered HTTP 404',
    })
    expect(await fs.readdir(path.dirname(image()))).toEqual([])
  })

  it('downloads from where bjarneo keeps its images', async () => {
    const id = 'dark/cyan/1700x1202_aesthetic_neon-car2.jpg'
    routes[`https://wallpapers.hel1.your-objectstorage.com/${id}`] = () => new Response(IMAGE_BYTES)
    const { remote } = makeBjarneo()
    await remote.browse({})
    expect(await remote.mutate({ kind: 'download', id })).toEqual({ success: true })
    const saved = JSON.parse(
      await fs.readFile(path.join(tmp, 'downloads', 'bjarneo', '.meta', `${id}.json`), 'utf8'),
    )
    expect(saved).toMatchObject({
      title: 'Neon Car2',
      category: 'aesthetic',
      width: 1700,
      height: 1202,
    })
  })
})
