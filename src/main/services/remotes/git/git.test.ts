import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  DEFAULT_GIT_REPOSITORIES,
  GIT_PAGE_SIZE,
  type GitRepository,
} from '@wallpaperx/contracts/git'
import { isRemoteUnavailableError } from '../remote.utils'
import { GitRemote } from './git'
import { encodeGitCursor } from './git.utils'

vi.mock('../../settings', () => ({ settingsService: { getSetting: vi.fn(() => []) } }))

const fixture = (name: string): Promise<string> =>
  fs.readFile(path.join(__dirname, 'fixtures', name), 'utf8')

const WALLS_INDEX = 'https://raw.githubusercontent.com/dharmx/walls/main/docs/manifest.json'
const WALLPAPERS_INDEX = 'https://raw.githubusercontent.com/bjarneo/wallpapers/main/wallpapers.json'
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

function makeRemote(repositories: readonly GitRepository[] = DEFAULT_GIT_REPOSITORIES) {
  const fake = fakeFetch(routes)
  const remote = new GitRemote({
    fetch: fake.fetch,
    repositories: () => repositories,
    folder: async () => path.join(tmp, 'downloads', 'git'),
    indexFolder: async () => path.join(tmp, 'git-indexes'),
    emitStatusChange,
    emitControlsChange,
    now: () => now,
  })
  return { remote, ...fake }
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-remote-'))
  now = 1_000_000
  emitStatusChange = vi.fn<() => void>()
  emitControlsChange = vi.fn<() => void>()
  routes = {
    [WALLS_INDEX]: json(await fixture('walls-manifest.json')),
    [WALLPAPERS_INDEX]: json(await fixture('wallpapers.json')),
  }
})

afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('GitRemote browse', () => {
  it('pages every repository by offset, and reads page numbers too', async () => {
    const { remote } = makeRemote()
    const first = await remote.browse({})
    expect(first.total).toBe(12)
    expect(first.pageSize).toBe(GIT_PAGE_SIZE)
    expect(first.nextCursor).toBeUndefined()
    expect(first.items[0].author).toBe('dharmx/walls')
    expect(first.items.at(-1)?.author).toBe('bjarneo/wallpapers')

    const later = await remote.browse({ cursor: encodeGitCursor(10) })
    expect(later.items.map((item) => item.id)).toEqual(first.items.slice(10).map((item) => item.id))
    const second = await remote.browse({ cursor: btoa(JSON.stringify({ p: 2 })) })
    expect(second.items).toEqual([])
  })

  it('searches and filters locally, and a limit answers a preview', async () => {
    const { remote, calls } = makeRemote()
    const found = await remote.browse({ search: 'statue', filters: { tone: ['light'] } })
    expect(found.items.map((item) => item.title)).toEqual([
      'A Statue of a Woman with Wings and a Plant',
    ])

    const preview = await remote.browse({ filters: { repository: ['dharmx/walls'] }, limit: 2 })
    expect(preview.items).toHaveLength(2)
    expect(preview.nextCursor).toBeUndefined()
    // Both indexes were fetched once; the second and third browse read them from memory
    expect(calls.map((call) => call.url).toSorted()).toEqual(
      [WALLS_INDEX, WALLPAPERS_INDEX].toSorted(),
    )
  })

  it('saves the index, and checks it with its ETag once it is old', async () => {
    const first = makeRemote()
    await first.remote.browse({})
    const saved = JSON.parse(
      await fs.readFile(path.join(tmp, 'git-indexes', 'dharmx__walls.json'), 'utf8'),
    )
    expect(saved).toMatchObject({ slug: 'dharmx/walls', format: 'walls-manifest', etag: '"v1"' })

    // A new launch reads the saved copy without asking GitHub
    const relaunch = makeRemote()
    await relaunch.remote.browse({})
    expect(relaunch.calls).toEqual([])

    now += 60 * 60 * 1000
    await relaunch.remote.browse({})
    expect(
      relaunch.calls.map((call) => new Headers(call.init?.headers).get('If-None-Match')),
    ).toEqual(['"v1"', '"v1"'])
    expect((await relaunch.remote.browse({})).total).toBe(12)
  })

  it('finds the index of a repository the user added, and remembers where', async () => {
    routes['https://raw.githubusercontent.com/someone/walls-fork/HEAD/docs/manifest.json'] = () =>
      new Response('Not Found', { status: 404 })
    routes['https://raw.githubusercontent.com/someone/walls-fork/HEAD/wallpapers.json'] = json(
      await fixture('wallpapers.json'),
    )
    const { remote } = makeRemote([{ slug: 'someone/walls-fork' }])
    const page = await remote.browse({})
    expect(page.total).toBe(6)
    expect(page.items[0].id).toBe(
      'someone/walls-fork/dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
    )
    expect(emitControlsChange).toHaveBeenCalled()
  })

  it('names a repository without an index, and keeps browsing the rest', async () => {
    const { remote } = makeRemote([...DEFAULT_GIT_REPOSITORIES, { slug: 'someone/empty' }])
    expect((await remote.browse({})).total).toBe(12)
    expect(remote.status()).toEqual({
      state: 'ready',
      message: 'someone/empty has no wallpaper index the app can read.',
      downloads: [],
    })
  })

  it('is unavailable while GitHub cannot be reached, then tries again', async () => {
    routes[WALLS_INDEX] = () => Promise.reject(new TypeError('fetch failed'))
    routes[WALLPAPERS_INDEX] = () => Promise.reject(new TypeError('fetch failed'))
    const { remote } = makeRemote()

    const error = await remote.browse({}).catch((caught: unknown) => caught)
    expect(isRemoteUnavailableError(error)).toBe(true)
    expect(remote.status()).toMatchObject({
      state: 'unavailable',
      message: "GitHub can't be reached. Check your internet connection.",
    })
    expect(emitStatusChange).toHaveBeenCalled()

    now += 31_000
    expect(remote.status().state).toBe('ready')
    remote.dispose()
  })

  it('has no repositories to browse when the list is empty', async () => {
    const { remote } = makeRemote([])
    expect(remote.status()).toMatchObject({
      state: 'unavailable',
      message: 'No git repositories added yet.',
    })
    await expect(remote.browse({})).rejects.toThrow('No git repositories added yet.')
  })

  it('offers controls from the indexes once they load', async () => {
    const { remote } = makeRemote()
    expect(remote.controls.sections.map((section) => section.id)).toEqual([
      'repository:dharmx/walls',
      'repository:bjarneo/wallpapers',
    ])
    await vi.waitFor(() => expect(emitControlsChange).toHaveBeenCalled())
    expect(remote.controls.filters.map((field) => field.key)).toEqual([
      'repository',
      'category',
      'tone',
      'color',
      'resolution',
    ])
  })
})

const ID = 'dharmx/walls/anime/a_beach_with_a_bridge_and_trees.jpg'
const IMAGE_URL =
  'https://raw.githubusercontent.com/dharmx/walls/main/anime/a_beach_with_a_bridge_and_trees.jpg'
const image = () =>
  path.join(tmp, 'downloads', 'git', 'dharmx/walls/anime/a_beach_with_a_bridge_and_trees.jpg')
const meta = () =>
  path.join(
    tmp,
    'downloads',
    'git',
    '.meta',
    'dharmx/walls/anime/a_beach_with_a_bridge_and_trees.jpg.json',
  )

describe('GitRemote mutate', () => {
  beforeEach(() => {
    routes[IMAGE_URL] = () =>
      new Response(IMAGE_BYTES, { headers: { 'content-length': String(IMAGE_BYTES.length) } })
  })

  it('downloads one file into the folder, with what the index says beside it', async () => {
    const { remote, calls } = makeRemote()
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
    const { remote } = makeRemote()
    await remote.mutate({ kind: 'download', id: ID })
    expect(await remote.mutate({ kind: 'remove', id: ID })).toEqual({ success: true })
    await expect(fs.stat(image())).rejects.toThrow()
    await expect(fs.stat(meta())).rejects.toThrow()
    expect(await remote.mutate({ kind: 'remove', id: ID })).toEqual({
      success: false,
      error: 'This wallpaper is not downloaded',
    })
  })

  it('refuses ids outside the repositories, unsafe paths and files that are not images', async () => {
    const { remote, calls } = makeRemote()
    expect(await remote.mutate({ kind: 'download', id: 'dharmx/walls/../../x.jpg' })).toEqual({
      success: false,
      error: 'Invalid git wallpaper id',
    })
    expect(await remote.mutate({ kind: 'download', id: 'someone/else/a.jpg' })).toEqual({
      success: false,
      error: 'someone/else is not one of your git repositories',
    })
    expect(await remote.mutate({ kind: 'download', id: 'dharmx/walls/animated/a.mp4' })).toEqual({
      success: false,
      error: 'Only images can be downloaded',
    })
    expect(calls).toEqual([])
  })

  it('reports a failed download and leaves nothing behind', async () => {
    routes[IMAGE_URL] = () => new Response('gone', { status: 404 })
    const { remote } = makeRemote()
    expect(await remote.mutate({ kind: 'download', id: ID })).toEqual({
      success: false,
      error: 'The image answered HTTP 404',
    })
    expect(await fs.readdir(path.dirname(image()))).toEqual([])
  })

  it('downloads from where bjarneo/wallpapers keeps its images', async () => {
    const id = 'bjarneo/wallpapers/dark/cyan/1700x1202_aesthetic_neon-car2.jpg'
    routes[
      'https://wallpapers.hel1.your-objectstorage.com/dark/cyan/1700x1202_aesthetic_neon-car2.jpg'
    ] = () => new Response(IMAGE_BYTES)
    const { remote } = makeRemote()
    await remote.browse({})
    expect(await remote.mutate({ kind: 'download', id })).toEqual({ success: true })
    const saved = JSON.parse(
      await fs.readFile(path.join(tmp, 'downloads', 'git', '.meta', `${id}.json`), 'utf8'),
    )
    expect(saved).toMatchObject({
      title: 'Neon Car2',
      category: 'aesthetic',
      width: 1700,
      height: 1202,
    })
  })
})
