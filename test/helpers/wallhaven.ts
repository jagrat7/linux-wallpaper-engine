import * as http from 'node:http'
import fc from 'fast-check'
import { vi } from 'vite-plus/test'
import {
  WALLHAVEN_CATEGORY_OPTIONS,
  WALLHAVEN_COLOR_OPTIONS,
  WALLHAVEN_PAGE_SIZE,
  WALLHAVEN_RATE_LIMIT,
} from '@wallpaperx/contracts/wallhaven'

// A fake Wallhaven on 127.0.0.1, for the property tests. `fetch` is stubbed in
// the test process so wallhaven.cc and its image hosts reach this server, and
// every other host is refused: a test can never reach the real Wallhaven. The
// server answers like the API at https://wallhaven.cc/help/api: searches of 24
// a page filtered by their query, `/w/<id>` with tags and uploader, and the
// images. A test can make it answer 429s, hang, send bad JSON or drop the
// connection, and can make it count calls against the 45-a-minute limit.

/** One wallpaper in the fake catalog. */
export interface FakeListing {
  id: string
  category: 'general' | 'anime' | 'people'
  purity: 'sfw' | 'sketchy' | 'nsfw'
  width: number
  height: number
  /** As Wallhaven names it, such as `16x9`. */
  ratio: string
  colors: string[]
  tags: string[]
  uploader?: string
  source?: string
  extension: 'jpg' | 'png'
  fileSize: number
}

/** What the server does with the next API call, instead of answering it. */
export type FakeTrouble =
  | { kind: 'status'; status: number; retryAfter?: string }
  | { kind: 'hang' }
  /** Sends the headers and part of the body, then nothing more. */
  | { kind: 'stall' }
  | { kind: 'bad-json' }
  | { kind: 'wrong-shape' }
  | { kind: 'drop' }
  /** A search answer with `count` wallpapers on one page, all of the catalog's first. */
  | { kind: 'huge'; count: number }

export interface FakeWallhaven {
  catalog: FakeListing[]
  /** API calls answered so far, as their URL on wallhaven.cc. */
  readonly calls: URL[]
  /** Image requests so far, by wallpaper id. */
  readonly imageCalls: string[]
  /** Answers given in place of the next API calls, first first. */
  readonly troubles: FakeTrouble[]
  /** API calls refused with 429 because they went over 45 in a minute of `clock`. */
  refused: number
  /** When set, the server counts API calls against Wallhaven's limit by this clock, read as each goes out. */
  clock: (() => number) | null
  /** Ids whose image answers 503, or drops the connection half way. */
  failingImages: Map<string, 'status' | 'drop'>
  /** Sends the first part of each image, then waits for `release()`. */
  holdImages(): void
  release(): void
  /** The bytes served for `id`'s image. */
  imageBytes(listing: FakeListing): Buffer
  reset(): void
  dispose(): Promise<void>
}

const HOSTS = ['wallhaven.cc', 'w.wallhaven.cc', 'th.wallhaven.cc']
const CLOCK_HEADER = 'x-test-clock'

/** The URL Wallhaven gives for `listing`'s image. */
export const imageUrl = (listing: FakeListing) =>
  `https://w.wallhaven.cc/full/${listing.id.slice(0, 2)}/wallhaven-${listing.id}.${listing.extension}`

/** The URL Wallhaven gives for `listing`'s large thumbnail, which the Browse page shows. */
export const thumbUrl = (listing: FakeListing) =>
  `https://th.wallhaven.cc/lg/${listing.id.slice(0, 2)}/${listing.id}.jpg`

const listingJson = (listing: FakeListing) => ({
  id: listing.id,
  url: `https://wallhaven.cc/w/${listing.id}`,
  short_url: `https://whvn.cc/${listing.id}`,
  views: 10,
  favorites: 1,
  source: listing.source ?? '',
  purity: listing.purity,
  category: listing.category,
  dimension_x: listing.width,
  dimension_y: listing.height,
  resolution: `${listing.width}x${listing.height}`,
  ratio: listing.ratio,
  file_size: listing.fileSize,
  file_type: listing.extension === 'png' ? 'image/png' : 'image/jpeg',
  created_at: '2026-11-30 12:00:00',
  colors: listing.colors.map((color) => `#${color}`),
  path: imageUrl(listing),
  thumbs: {
    large: thumbUrl(listing),
    original: `https://th.wallhaven.cc/orig/${listing.id.slice(0, 2)}/${listing.id}.jpg`,
    small: `https://th.wallhaven.cc/small/${listing.id.slice(0, 2)}/${listing.id}.jpg`,
  },
})

/** The listings a search URL asks for, as Wallhaven filters them. */
export function searchModel(catalog: readonly FakeListing[], params: URLSearchParams) {
  const categories = params.get('categories') ?? '111'
  const purity = params.get('purity') ?? '100'
  const q = params.get('q')?.toLowerCase()
  const atleast = /^(\d+)x(\d+)$/.exec(params.get('atleast') ?? '')
  const ratios = params.get('ratios')?.split(',')
  const color = params.get('colors')
  return catalog.filter(
    (listing) =>
      categories[WALLHAVEN_CATEGORY_OPTIONS.findIndex((o) => o.value === listing.category)] ===
        '1' &&
      purity[['sfw', 'sketchy', 'nsfw'].indexOf(listing.purity)] === '1' &&
      (!q || listing.tags.some((tag) => tag.toLowerCase().includes(q))) &&
      (!atleast || (listing.width >= Number(atleast[1]) && listing.height >= Number(atleast[2]))) &&
      (!ratios || ratios.includes(listing.ratio)) &&
      (!color || listing.colors.includes(color)),
  )
}

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** Starts the fake Wallhaven and points the test process's `fetch` at it. */
export async function startFakeWallhaven(): Promise<FakeWallhaven> {
  const sockets = new Set<import('node:net').Socket>()
  let held: PromiseWithResolvers<void> | null = null
  const sent: number[] = []

  const fake: FakeWallhaven = {
    catalog: [],
    calls: [],
    imageCalls: [],
    troubles: [],
    refused: 0,
    clock: null,
    failingImages: new Map(),
    holdImages() {
      held = Promise.withResolvers<void>()
    },
    release() {
      held?.resolve()
      held = null
    },
    imageBytes(listing) {
      const bytes = Buffer.alloc(listing.fileSize)
      for (let index = 0; index < bytes.length; index++) {
        bytes[index] = (index * 31 + listing.id.charCodeAt(index % listing.id.length)) & 0xff
      }
      return bytes
    },
    reset() {
      fake.catalog = []
      fake.calls.length = 0
      fake.imageCalls.length = 0
      fake.troubles.length = 0
      fake.refused = 0
      fake.clock = null
      fake.failingImages.clear()
      sent.length = 0
      fake.release()
    },
    async dispose() {
      fake.release()
      vi.unstubAllGlobals()
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }

  const answerApi = (url: URL, req: http.IncomingMessage, res: http.ServerResponse) => {
    fake.calls.push(url)
    const sentAt = req.headers[CLOCK_HEADER]
    if (typeof sentAt === 'string') {
      const now = Number(sentAt)
      const recent = sent.filter((at) => now - at < WALLHAVEN_RATE_LIMIT.windowMs)
      sent.splice(0, sent.length, ...recent)
      if (recent.length >= WALLHAVEN_RATE_LIMIT.calls) {
        fake.refused++
        return json(res, 429, { error: 'Too Many Requests' })
      }
      sent.push(now)
    }

    const trouble = fake.troubles.shift()
    if (trouble?.kind === 'status') {
      res.writeHead(trouble.status, {
        'content-type': 'application/json',
        ...(trouble.retryAfter !== undefined && { 'retry-after': trouble.retryAfter }),
      })
      return res.end('{}')
    }
    if (trouble?.kind === 'hang') return
    if (trouble?.kind === 'stall') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.write('{"data":[')
    }
    if (trouble?.kind === 'drop') return res.socket?.destroy()
    if (trouble?.kind === 'bad-json') {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end('<html>Just a moment...</html>')
    }
    if (trouble?.kind === 'huge' && fake.catalog[0]) {
      const first = listingJson(fake.catalog[0])
      return json(res, 200, {
        data: Array.from({ length: trouble.count }, (_, index) => ({ ...first, id: `h${index}` })),
        meta: { current_page: 1, last_page: 2, per_page: 24, total: trouble.count * 2 },
      })
    }
    if (trouble?.kind === 'wrong-shape') return json(res, 200, { data: [{ id: 1 }], meta: null })

    const info = /^\/api\/v1\/w\/([^/]+)$/.exec(url.pathname)
    if (info) {
      const listing = fake.catalog.find((entry) => entry.id === decodeURIComponent(info[1]))
      if (!listing) return json(res, 404, { error: 'Nothing here' })
      return json(res, 200, {
        data: {
          ...listingJson(listing),
          uploader: listing.uploader
            ? { username: listing.uploader, group: 'User', avatar: {} }
            : undefined,
          tags: listing.tags.map((name, index) => ({ id: index + 1, name, alias: '' })),
        },
      })
    }
    if (url.pathname === '/api/v1/search') {
      const found = searchModel(fake.catalog, url.searchParams)
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1))
      const lastPage = Math.max(1, Math.ceil(found.length / WALLHAVEN_PAGE_SIZE))
      return json(res, 200, {
        data: found
          .slice((page - 1) * WALLHAVEN_PAGE_SIZE, page * WALLHAVEN_PAGE_SIZE)
          .map(listingJson),
        meta: {
          current_page: page,
          last_page: lastPage,
          // Wallhaven has answered this as a string
          per_page: String(WALLHAVEN_PAGE_SIZE),
          total: found.length,
          query: url.searchParams.get('q'),
          seed: url.searchParams.get('seed'),
        },
      })
    }
    return json(res, 404, { error: 'Nothing here' })
  }

  const answerImage = async (url: URL, res: http.ServerResponse) => {
    const name = /\/wallhaven-([a-z0-9]+)\.(jpg|png)$/.exec(url.pathname)
    const listing = name && fake.catalog.find((entry) => entry.id === name[1])
    if (!listing) return json(res, 404, {})
    fake.imageCalls.push(listing.id)
    const failing = fake.failingImages.get(listing.id)
    if (failing === 'status') return json(res, 503, {})
    const bytes = fake.imageBytes(listing)
    res.writeHead(200, {
      'content-type': listing.extension === 'png' ? 'image/png' : 'image/jpeg',
      'content-length': String(bytes.length),
    })
    const half = Math.floor(bytes.length / 2)
    res.write(bytes.subarray(0, half))
    if (failing === 'drop') return res.socket?.destroy()
    if (held) await held.promise
    res.end(bytes.subarray(half))
  }

  const server = http.createServer((req, res) => {
    const [, host = '', ...rest] = (req.url ?? '/').split('/')
    const url = new URL(`https://${host}/${rest.join('/')}`)
    if (host === 'wallhaven.cc') return answerApi(url, req, res)
    void answerImage(url, res)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The fake Wallhaven did not listen')
  const { port } = address

  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input : input.url,
    )
    if (url.protocol !== 'https:' || !HOSTS.includes(url.hostname)) {
      return Promise.reject(
        new TypeError(`fetch failed: ${url.hostname} is not reachable in tests`),
      )
    }
    // The test's clock when the call went out, which the server counts the limit by
    const headers = new Headers(init?.headers)
    if (fake.clock) headers.set(CLOCK_HEADER, String(fake.clock()))
    return realFetch(`http://127.0.0.1:${port}/${url.hostname}${url.pathname}${url.search}`, {
      ...init,
      headers,
    })
  })
  return fake
}

// ── Arbitraries ────────────────────────────────────────────────────────────

/** Resolutions and the ratio Wallhaven files them under. */
export const SIZES = [
  { width: 1920, height: 1080, ratio: '16x9' },
  { width: 2560, height: 1440, ratio: '16x9' },
  { width: 3840, height: 2160, ratio: '16x9' },
  { width: 1920, height: 1200, ratio: '16x10' },
  { width: 3440, height: 1440, ratio: '21x9' },
  { width: 5120, height: 1440, ratio: '32x9' },
  { width: 1600, height: 1200, ratio: '4x3' },
  { width: 1080, height: 1920, ratio: '9x16' },
  { width: 1280, height: 1024, ratio: '5x4' },
] as const

/** A tag as uploaders write them: unicode, punctuation and spaces included. */
export const fakeTag = fc.oneof(
  fc.constantFrom(
    'nature',
    'Landscape',
    'space',
    'city',
    'Léa Pinto',
    'Goat (movie)',
    '日本',
    'a/b',
  ),
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 16 }).filter((tag) => tag.trim() !== ''),
)

/** A catalog of distinct ids. */
export const fakeCatalog = (options: { minLength?: number; maxLength: number }) =>
  fc
    .uniqueArray(
      fc.record(
        {
          id: fc.stringMatching(/^[a-z0-9]{6}$/),
          category: fc.constantFrom<FakeListing['category'][]>('general', 'anime', 'people'),
          purity: fc.constantFrom<FakeListing['purity'][]>('sfw', 'sfw', 'sketchy', 'nsfw'),
          size: fc.constantFrom(...SIZES),
          colors: fc.subarray(
            WALLHAVEN_COLOR_OPTIONS.slice(0, 6).map((option) => option.value),
            { maxLength: 3 },
          ),
          tags: fc.array(fakeTag, { maxLength: 5 }),
          uploader: fc.option(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 12 }), {
            nil: undefined,
          }),
          source: fc.option(fc.constantFrom('https://example.invalid/art', ''), { nil: undefined }),
          extension: fc.constantFrom<FakeListing['extension'][]>('jpg', 'png'),
          fileSize: fc.integer({ min: 1, max: 70_000 }),
        },
        {
          requiredKeys: [
            'id',
            'category',
            'purity',
            'size',
            'colors',
            'tags',
            'extension',
            'fileSize',
          ],
        },
      ),
      { ...options, selector: (entry) => entry.id },
    )
    .map((entries) =>
      entries.map(({ size, ...entry }): FakeListing => ({
        ...entry,
        width: size.width,
        height: size.height,
        ratio: size.ratio,
      })),
    )
