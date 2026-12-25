import { createHash } from 'node:crypto'
import * as http from 'node:http'
import type { Socket } from 'node:net'
import fc from 'fast-check'
import { vi } from 'vite-plus/test'
import {
  BJARNEO_SOURCE,
  DHARMX_SOURCE,
  GITHUB_RAW_URL,
  type IndexCatalogId,
  type IndexCatalogSource,
} from '@wallpaperx/contracts/index-catalog'

// The two index catalogs, dharmx and bjarneo, served from 127.0.0.1 for the
// property tests. `fetch` is stubbed in the test process so
// raw.githubusercontent.com (both indexes, dharmx's images) and bjarneo's object
// storage (its images and previews) reach this server, and every other host,
// wsrv.nl included, is refused: a test never reaches GitHub, Hetzner or the
// preview proxy. Each index is generated from `files` in the catalog's own
// format, with an ETag, and answers 304 to a matching `If-None-Match`. A test
// can make the next index request fail, hang, stall half way or send something
// unreadable, and make an image fail, stall or wait.

/** One file a fake catalog's index lists, unsafe and unshowable ones included. */
export interface FakeCatalogFile {
  /** As the index names it. */
  path: string
  /** dharmx's `alt`, bjarneo's `title`. */
  title?: string
  /** dharmx's `category`, bjarneo's `theme`. */
  category?: string
  /** bjarneo only. */
  tone?: string
  color?: string
  tags?: string[]
  /** The size the index gives, which may be missing or wrong. */
  width?: number
  height?: number
  bytes?: number
  /** dharmx's `type`: `image`, `video`, or anything. */
  type?: string
  /** bjarneo's `medium_path`, a preview served beside the images. */
  preview?: string
  /** The size the served image really is, written in its PNG header. */
  pixels: { width: number; height: number }
  /** How many bytes the served image is. */
  size: number
}

/** What the server does with the next index request, instead of answering it. */
export type FakeTrouble =
  | { kind: 'status'; status: number }
  /** Never answers. */
  | { kind: 'hang' }
  /** Sends the headers and the first half, then nothing more. */
  | { kind: 'stall' }
  /** Closes the connection. */
  | { kind: 'drop' }
  | { kind: 'bad-json' }
  | { kind: 'wrong-shape' }
  /** A readable index with no images in it. */
  | { kind: 'empty' }

export interface FakeCatalog {
  readonly source: IndexCatalogSource
  files: FakeCatalogFile[]
  /** Characters of generated colour themes added to each bjarneo entry, as most of the real file is. */
  padding: number
  /** Index requests so far: whether they named an ETag, and the status answered. */
  readonly indexCalls: { conditional: boolean; status: number }[]
  /** Answers given in place of the next index requests, first first. */
  readonly troubles: FakeTrouble[]
}

export type FakeImageFailure = 'status' | 'missing' | 'drop' | 'stall'

export interface FakeCatalogs {
  readonly dharmx: FakeCatalog
  readonly bjarneo: FakeCatalog
  catalog(id: IndexCatalogId): FakeCatalog
  /** Image and preview requests so far, as `<id>:<path>`. */
  readonly imageCalls: string[]
  /** Images by `<id>:<path>` that answer 503 or 404, drop or stall half way. */
  readonly failingImages: Map<string, FakeImageFailure>
  /** Sends the first half of each image, then waits for `release()`. */
  holdImages(): void
  release(): void
  /** The file served at `path` of catalog `id`, as an image or a preview: the first the index lists there. */
  served(id: IndexCatalogId, path: string): FakeCatalogFile | undefined
  /** The bytes served for `path` of `file`: a PNG header with its pixels, then filler. */
  imageBytes(file: FakeCatalogFile, path?: string): Buffer
  /** The index file served now, and its ETag. */
  index(id: IndexCatalogId): { body: string; etag: string }
  reset(): void
  dispose(): Promise<void>
}

const RAW_HOST = new URL(GITHUB_RAW_URL).hostname
const MEDIA_HOST = new URL(BJARNEO_SOURCE.mediaUrl ?? '').hostname
const HOSTS = [RAW_HOST, MEDIA_HOST]

const defined = <T extends object>(value: T): T =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same object without undefined fields
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** dharmx/walls' `docs/manifest.json` for `files`. */
function dharmxManifest(files: readonly FakeCatalogFile[]) {
  const counts = new Map<string, number>()
  for (const file of files) {
    if (file.category) counts.set(file.category, (counts.get(file.category) ?? 0) + 1)
  }
  return {
    generatedAt: '2026-11-18T10:04:37.042Z',
    categories: [...counts].map(([slug, count]) => ({ slug, label: slug, count })),
    files: files.map((file) =>
      defined({
        category: file.category,
        name: baseName(file.path),
        path: file.path,
        ext: baseName(file.path).split('.').at(-1),
        type: file.type,
        bytes: file.bytes,
        alt: file.title,
        width: file.width,
        height: file.height,
      }),
    ),
  }
}

/** bjarneo/wallpapers' `wallpapers.json` for `files`, each with `padding` characters of themes. */
function bjarneoIndex(files: readonly FakeCatalogFile[], padding: number) {
  const themes = padding > 0 ? { nord: { colors: { accent: '#a598bb'.repeat(padding / 7) } } } : {}
  return Object.fromEntries(
    files.map((file) => [
      file.path,
      defined({
        title: file.title,
        description: file.title ? `${file.title}. A wallpaper.` : undefined,
        tags: file.tags,
        tone: file.tone,
        color: file.color,
        colors: ['#06062A', '#070837'],
        theme: file.category,
        scheme: 'Custom',
        width: file.width,
        height: file.height,
        dimensions: file.width && file.height ? `${file.width}x${file.height}` : undefined,
        size_bytes: file.bytes,
        thumb_path: file.preview?.replace('/medium/', '/thumb/'),
        medium_path: file.preview,
        themes,
      }),
    ]),
  )
}

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const makeCatalog = (source: IndexCatalogSource): FakeCatalog => ({
  source,
  files: [],
  padding: 0,
  indexCalls: [],
  troubles: [],
})

/** Starts both fake catalogs and points the test process's `fetch` at them. */
export async function startFakeCatalogs(): Promise<FakeCatalogs> {
  const sockets = new Set<Socket>()
  let held: PromiseWithResolvers<void> | null = null
  // Requests left waiting on purpose, answered or closed by `reset` and `dispose`
  const waiting = new Set<http.ServerResponse>()

  const catalogs = { dharmx: makeCatalog(DHARMX_SOURCE), bjarneo: makeCatalog(BJARNEO_SOURCE) }
  // The last index body made, so a big one is not stringified for every request
  const bodies = new Map<IndexCatalogId, { files: unknown; padding: number; body: string }>()

  const index = (id: IndexCatalogId) => {
    const catalog = catalogs[id]
    let made = bodies.get(id)
    if (!made || made.files !== catalog.files || made.padding !== catalog.padding) {
      const body = JSON.stringify(
        id === 'dharmx'
          ? dharmxManifest(catalog.files)
          : bjarneoIndex(catalog.files, catalog.padding),
      )
      made = { files: catalog.files, padding: catalog.padding, body }
      bodies.set(id, made)
    }
    return { body: made.body, etag: `"${createHash('sha1').update(made.body).digest('hex')}"` }
  }

  const fake: FakeCatalogs = {
    ...catalogs,
    catalog: (id) => catalogs[id],
    served: (id, path) =>
      catalogs[id].files.find((candidate) => candidate.path === path || candidate.preview === path),
    imageCalls: [],
    failingImages: new Map(),
    holdImages() {
      held = Promise.withResolvers<void>()
    },
    release() {
      held?.resolve()
      held = null
    },
    imageBytes(file, path = file.path) {
      const bytes = Buffer.alloc(Math.max(file.size, 33))
      // A PNG signature and IHDR with the file's real size, which the provider reads
      bytes.writeUInt32BE(0x89504e47, 0)
      bytes.writeUInt32BE(0x0d0a1a0a, 4)
      bytes.writeUInt32BE(13, 8)
      bytes.write('IHDR', 12)
      bytes.writeUInt32BE(file.pixels.width, 16)
      bytes.writeUInt32BE(file.pixels.height, 20)
      for (let at = 33; at < bytes.length; at++) {
        bytes[at] = (at * 31 + path.charCodeAt(at % path.length)) & 0xff
      }
      return bytes
    },
    index,
    reset() {
      for (const catalog of Object.values(catalogs)) {
        catalog.files = []
        catalog.padding = 0
        catalog.indexCalls.length = 0
        catalog.troubles.length = 0
      }
      bodies.clear()
      fake.imageCalls.length = 0
      fake.failingImages.clear()
      fake.release()
      for (const res of waiting) res.socket?.destroy()
      waiting.clear()
    },
    async dispose() {
      fake.reset()
      vi.unstubAllGlobals()
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }

  const answerIndex = (id: IndexCatalogId, req: http.IncomingMessage, res: http.ServerResponse) => {
    const catalog = catalogs[id]
    const conditional = typeof req.headers['if-none-match'] === 'string'
    const record = (status: number) => catalog.indexCalls.push({ conditional, status })
    const trouble = catalog.troubles.shift()
    if (trouble?.kind === 'status') {
      record(trouble.status)
      return json(res, trouble.status, {})
    }
    if (trouble?.kind === 'hang') {
      record(0)
      waiting.add(res)
      return
    }
    if (trouble?.kind === 'drop') {
      record(0)
      return res.socket?.destroy()
    }
    if (trouble?.kind === 'bad-json') {
      record(200)
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end('<html>Rate limit exceeded</html>')
    }
    if (trouble?.kind === 'wrong-shape') {
      record(200)
      return json(res, 200, id === 'dharmx' ? { files: 'none' } : [1, 2, 3])
    }
    if (trouble?.kind === 'empty') {
      record(200)
      return json(res, 200, id === 'dharmx' ? { categories: [], files: [] } : {})
    }

    const { body, etag } = index(id)
    if (trouble?.kind !== 'stall' && req.headers['if-none-match'] === etag) {
      record(304)
      res.writeHead(304, { etag })
      return res.end()
    }
    record(200)
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(Buffer.byteLength(body)),
      etag,
    })
    if (trouble?.kind === 'stall') {
      res.write(body.slice(0, Math.floor(body.length / 2)))
      waiting.add(res)
      return
    }
    res.end(body)
  }

  const answerImage = async (id: IndexCatalogId, path: string, res: http.ServerResponse) => {
    fake.imageCalls.push(`${id}:${path}`)
    const file = fake.served(id, path)
    const failing = fake.failingImages.get(`${id}:${path}`)
    if (!file || failing === 'missing') return json(res, 404, {})
    if (failing === 'status') return json(res, 503, {})
    const bytes = fake.imageBytes(file, path)
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(bytes.length) })
    const half = Math.floor(bytes.length / 2)
    res.write(bytes.subarray(0, half))
    if (failing === 'drop') return res.socket?.destroy()
    if (failing === 'stall') {
      waiting.add(res)
      return
    }
    if (held) await held.promise
    res.end(bytes.subarray(half))
  }

  const route = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const [, host = '', ...rest] = (req.url ?? '/').split('?')[0].split('/')
    let segments: string[]
    try {
      segments = rest.map((segment) => decodeURIComponent(segment))
    } catch {
      return json(res, 400, {})
    }
    if (host === MEDIA_HOST) return void answerImage('bjarneo', segments.join('/'), res)
    if (host !== RAW_HOST) return json(res, 404, {})
    for (const catalog of Object.values(catalogs)) {
      const [owner, name] = catalog.source.repository.split('/')
      if (segments[0] !== owner || segments[1] !== name || segments[2] !== catalog.source.branch) {
        continue
      }
      const path = segments.slice(3).join('/')
      if (path === catalog.source.index) return answerIndex(catalog.source.id, req, res)
      // Only dharmx's images are in its repository
      if (catalog.source.id === 'dharmx') return void answerImage('dharmx', path, res)
    }
    return json(res, 404, {})
  }

  const server = http.createServer(route)
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('The fake catalogs did not listen')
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
    return realFetch(`http://127.0.0.1:${port}/${url.hostname}${url.pathname}${url.search}`, init)
  })
  return fake
}

// ── Arbitraries ────────────────────────────────────────────────────────────

/** A file name as the catalogs and their contributors write them, without the extension. */
export const fakeFileName = fc.oneof(
  fc.constantFrom(
    'a_beach_with_a_bridge_and_trees_01',
    '10667x6000_omarchy_glass-sphere__01',
    'Léa Pinto',
    '日本 夜',
    'x+y (1)',
    '100%',
    'what?#now',
    'a  b',
  ),
  fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,11}$/),
  fc
    .string({ unit: 'grapheme', minLength: 1, maxLength: 10 })
    .filter((name) => name.trim() === name && !/[/\\\0]/.test(name) && !name.startsWith('.')),
)

/** Extensions the catalogs hold: images the app shows, and others it must leave out. */
export const fakeExtension = fc.constantFrom(
  'jpg',
  'jpg',
  'png',
  'jpeg',
  'JPG',
  'gif',
  'bmp',
  'webp',
  'mp4',
  'txt',
)

/** A folder name as a category: dharmx's folders, bjarneo's themes. */
export const fakeCategory = fc.constantFrom(
  'abstract',
  'anime',
  'nature',
  'gruvbox-aj',
  'omarchy',
  '日本',
  'Space art',
)

/** Ways an index can name a path the app must never write: absolute, hidden, `..`, empty segments, a backslash. */
export const unsafePath = (path: string) =>
  fc.constantFrom(
    `../${path}`,
    `/${path}`,
    `./${path}`,
    `.meta/${path}`,
    `.hidden/${path}`,
    `${path}/../../x.jpg`,
    path.replace('/', '//'),
    path.replace('/', '\\'),
    `a/.${baseName(path)}.part`,
  )

const size = fc.option(fc.integer({ min: -1, max: 8000 }), { nil: undefined })

const fakeFile = (id: IndexCatalogId) =>
  fc
    .record({
      category: fakeCategory,
      tone: fc.constantFrom('dark', 'light'),
      color: fc.constantFrom('blue', 'red', 'green', 'gray', 'Purple'),
      name: fakeFileName,
      extension: fakeExtension,
      // One file in eight names a path the app must never write
      unsafe: fc.integer({ min: 0, max: 7 }).map((roll) => roll === 0),
      title: fc.option(
        fc.oneof(
          fc.constantFrom('a black and white drawing', 'Glass Sphere', 'Léa', '  spaced  '),
          fc.string({ unit: 'grapheme', maxLength: 16 }),
        ),
        { nil: undefined },
      ),
      tags: fc.array(fc.constantFrom('dark', 'sphere', 'Léa', 'statue wings', '日本'), {
        maxLength: 3,
      }),
      width: size,
      height: size,
      bytes: fc.option(fc.integer({ min: 0, max: 60_000 }), { nil: undefined }),
      type: fc.constantFrom(undefined, 'image', 'image', 'video', 'animated'),
      hasPreview: fc.boolean(),
      pixels: fc.constantFrom(
        { width: 1920, height: 1080 },
        { width: 3840, height: 2160 },
        { width: 2560, height: 1440 },
        { width: 1080, height: 1920 },
      ),
      size: fc.integer({ min: 33, max: 40_000 }),
    })
    .chain((raw) => {
      const folder = id === 'dharmx' ? raw.category : `${raw.tone}/${raw.color.toLowerCase()}`
      const path = `${folder}/${raw.name}.${raw.extension}`
      const file: FakeCatalogFile = {
        path,
        title: raw.title,
        category: raw.category,
        ...(id === 'bjarneo' && {
          tone: raw.tone,
          color: raw.color,
          tags: raw.tags,
          preview: raw.hasPreview ? `cache/medium/${path}` : undefined,
        }),
        ...(id === 'dharmx' && { type: raw.type }),
        width: raw.width,
        height: raw.height,
        bytes: raw.bytes,
        pixels: raw.pixels,
        size: raw.size,
      }
      return !raw.unsafe
        ? fc.constant(file)
        : unsafePath(path).map((unsafe) => ({ ...file, path: unsafe }))
    })

/**
 * The files of a fake catalog's index. dharmx can list a path twice; bjarneo's
 * index is an object keyed by path, so it cannot.
 */
export const fakeFiles = (id: IndexCatalogId, options: { minLength?: number; maxLength: number }) =>
  id === 'dharmx'
    ? fc
        .array(fakeFile(id), options)
        .chain((files) =>
          files.length === 0
            ? fc.constant(files)
            : fc
                .option(fc.nat(files.length - 1), { nil: undefined })
                .map((twice) =>
                  twice === undefined
                    ? files
                    : [...files, { ...files[twice], title: 'Listed twice' }],
                ),
        )
    : fc.uniqueArray(fakeFile(id), { ...options, selector: (file) => file.path })
