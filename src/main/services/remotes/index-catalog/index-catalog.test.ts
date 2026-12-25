import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect } from 'effect'
import fc from 'fast-check'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import {
  INDEX_CATALOG_IDS,
  INDEX_CATALOG_META_FOLDER,
  INDEX_CATALOG_PAGE_SIZE,
  INDEX_CATALOG_PREVIEW_WIDTH,
  INDEX_CATALOG_TTL_MS,
  type IndexCatalogId,
} from '@wallpaperx/contracts/index-catalog'
import type {
  BrowseQuery,
  RemoteAction,
  RemoteControls,
  RemoteItem,
} from '@wallpaperx/contracts/remote'
import { IMAGE_FILE_EXTENSIONS, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { encodeWorkshopCursor } from '../../../../shared/utils/workshop-cursor'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { waitFor, writeFakeSwaybg } from '#test/helpers/fake-commands'
import {
  fakeFiles,
  startFakeCatalogs,
  unsafePath,
  type FakeCatalogFile,
  type FakeCatalogs,
  type FakeImageFailure,
  type FakeTrouble,
} from '#test/helpers/index-catalogs'
import { clockedRuntime } from '#test/helpers/test-clock'
import { createTestEnv } from '#test/helpers/test-env'
import { InvalidationService } from '../../invalidation'
import type { IndexCatalogRemote } from './index-catalog'
import { ProviderService } from '../../providers/provider'

// The index catalogs, dharmx and bjarneo (JAG-231, ADR 0012), against the fake
// catalogs in test/helpers/index-catalogs.ts: a server on 127.0.0.1 that `fetch`
// reaches in place of raw.githubusercontent.com and bjarneo's object storage,
// and that refuses every other host. Browsing and downloads go through the RPC
// routes the Browse page calls; the library through the providers, on the test
// machine's database and userData folder. What hangs on time (the saved index's
// age, outages) runs the remote on Effect's TestClock, which the test moves
// (test/helpers/test-clock.ts).

const env = createTestEnv()
writeFakeSwaybg(env.bin)
let fake: FakeCatalogs

beforeAll(async () => {
  fake = await startFakeCatalogs()
})
afterAll(async () => {
  await fake.dispose()
  env.dispose()
})

const disposers: (() => void | Promise<void>)[] = []
/** Quits the app or remote a test launched before, as a property's next run starts. */
const quitPrevious = async () => {
  for (const dispose of disposers.splice(0)) await dispose()
}
afterEach(async () => {
  await quitPrevious()
  fake.reset()
})

const SAVED_INDEXES = () => path.join(env.userData, 'catalog-indexes')
const DOWNLOADS = (id: IndexCatalogId) => path.join(env.userData, 'downloads', id)
const forgetEverything = () => {
  fs.rmSync(SAVED_INDEXES(), { recursive: true, force: true })
  for (const id of INDEX_CATALOG_IDS) fs.rmSync(DOWNLOADS(id), { recursive: true, force: true })
}

const unreachable = (id: IndexCatalogId) =>
  `${id} can't be reached. Check your internet connection.`
const serverDown = (id: IndexCatalogId, status: number) =>
  `${id} is not answering right now (HTTP ${status}). Trying again shortly.`
const noImages = (id: IndexCatalogId) => `${id}'s wallpaper list has no images the app can read.`
const listAnswered = (id: IndexCatalogId, status: number) =>
  `${id}'s wallpaper list answered HTTP ${status}.`

const catalogId = fc.constantFrom(...INDEX_CATALOG_IDS)

// ── Launching ──────────────────────────────────────────────────────────────

/** A fresh app process without the database: the remotes, their routes and the invalidation service. */
const launchRemotes = async () => {
  await quitPrevious()
  vi.resetModules()
  const { makeAppRuntime, serviceOf } = await import('../../../runtime')
  const { inProcessCaller } = await import('../../../rpc/client')
  const { RemoteRpcs } = await import('../../../../shared/rpc/remote')
  const { RemoteHandlers } = await import('../../../rpc/routes/remote')
  const runtime = makeAppRuntime()
  const announced: string[] = []
  serviceOf(runtime, InvalidationService).subscribe((key) => announced.push(key))
  // Disposing the runtime disposes the remotes, as quitting does
  disposers.push(() => runtime.dispose())
  return { remote: inProcessCaller(RemoteRpcs, RemoteHandlers, runtime), announced }
}

/** A fresh launch of the whole app on the test machine's database. */
const launchApp = async () => {
  await quitPrevious()
  const app: TestApp = await bootApp(env)
  disposers.push(() => app.quit())
  const { inProcessCaller } = await import('../../../rpc/client')
  const { RemoteRpcs } = await import('../../../../shared/rpc/remote')
  const { ProviderRpcs } = await import('../../../../shared/rpc/provider')
  const { WallpaperRpcs } = await import('../../../../shared/rpc/wallpaper')
  const { RemoteHandlers } = await import('../../../rpc/routes/remote')
  const { ProviderHandlers } = await import('../../../rpc/routes/provider')
  const { WallpaperHandlers } = await import('../../../rpc/routes/wallpaper')
  const announced: string[] = []
  app.service(InvalidationService).subscribe((key) => announced.push(key))
  const providers = app.service(ProviderService)
  return {
    app,
    announced,
    remote: inProcessCaller(RemoteRpcs, RemoteHandlers, app.runtime),
    provider: inProcessCaller(ProviderRpcs, ProviderHandlers, app.runtime),
    wallpaper: inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime),
    /**
     * `id`'s downloads in the library, from a fresh scan or what the provider
     * remembers, each checked to say when it was added, then without it.
     */
    library: async (id: IndexCatalogId, fresh = true): Promise<Omit<Wallpaper, 'dateAdded'>[]> => {
      if (fresh) providers.refreshLibrary()
      const library = await app.run(providers.readLibrary({ settled: true }))
      return library
        .filter((wallpaper) => wallpaper.provider === id)
        .toSorted(byId)
        .map(({ dateAdded, ...wallpaper }) => {
          expect(dateAdded).toBeGreaterThan(0)
          return wallpaper
        })
    },
  }
}

/**
 * A catalog's remote on a clock the test moves, keeping its index in
 * `indexes`. A request times out after `timeoutMs` only in a call that
 * `expire`s it, once it has hung that long.
 */
const clockedRemote = async (
  id: IndexCatalogId,
  { timeoutMs = 5000, indexes = path.join(env.root, 'clocked-indexes'), now = 1_000_000 } = {},
) => {
  const { DharmxRemote } = await import('./dharmx/dharmx')
  const { BjarneoRemote } = await import('./bjarneo/bjarneo')
  const clock = await clockedRuntime({ start: now, timeoutMs })
  disposers.push(() => clock.dispose())
  const events = { statusAnnounced: 0, controlsAnnounced: 0 }
  const options = {
    emitStatusChange: () => {
      events.statusAnnounced++
    },
    emitControlsChange: () => {
      events.controlsAnnounced++
    },
    folder: async () => path.join(env.root, 'clocked-downloads', id),
    indexFolder: async () => indexes,
    timeoutMs,
  }
  const made: IndexCatalogRemote = await clock.make<IndexCatalogRemote>(
    id === 'dharmx' ? DharmxRemote.make(options) : BjarneoRemote.make(options),
  )
  const remote = {
    browse: (query: BrowseQuery, driving?: { expire?: boolean }) =>
      clock.run(made.browse(query), driving),
    /** Browses each of `queries` at once. */
    browseAll: (queries: BrowseQuery[]) =>
      clock.run(
        Effect.all(
          queries.map((query) => made.browse(query)),
          { concurrency: 'unbounded' },
        ),
      ),
    mutate: (action: RemoteAction, driving?: { expire?: boolean }) =>
      clock.run(made.mutate(action), driving),
    status: () => made.status(),
    get controls() {
      return made.controls
    },
  }
  return { remote, clock, events }
}

/** Whether `trouble` leaves a request waiting, so only its timeout ends it. */
const hangs = (trouble: FakeTrouble) => trouble.kind === 'hang' || trouble.kind === 'stall'

// ── What the index says: a model of ADR 0012's rules ───────────────────────

/** An image the app lists, as the index describes it. */
interface Listed {
  file: FakeCatalogFile
  path: string
  title: string
  category?: string
  tone?: string
  color?: string
  tags: string[]
  width?: number
  height?: number
  preview?: string
}

const trimmed = (value: string | undefined) => (value?.trim() ? value.trim() : undefined)
const positive = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
/** "anime/a_beach-01.jpg" → "A beach 01" */
const titleOfName = (file: string) =>
  capitalize(
    file
      .slice(file.lastIndexOf('/') + 1)
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim(),
  )

/** A path a download can write under its folder: relative, no hidden, `.` or `..` segment, no backslash or NUL. */
const isSafePath = (file: string) =>
  file !== '' &&
  !file.startsWith('/') &&
  !/[\\\0]/.test(file) &&
  file.split('/').every((segment) => segment !== '' && !segment.startsWith('.'))

/** An image the image renderer shows: the local provider's extensions. */
const isShownImage = (file: string) =>
  IMAGE_FILE_EXTENSIONS.some(
    (extension) => extension === file.slice(file.lastIndexOf('.')).toLowerCase(),
  )

/**
 * What the app lists from `files`, in the index's order: safe paths to images
 * it can show, each once, the first time. dharmx's videos are left out.
 */
function listed(id: IndexCatalogId, files: readonly FakeCatalogFile[]): Listed[] {
  const seen = new Set<string>()
  const out: Listed[] = []
  for (const file of files) {
    if (!isSafePath(file.path) || !isShownImage(file.path)) continue
    if (id === 'dharmx' && file.type !== undefined && file.type !== 'image') continue
    if (seen.has(file.path)) continue
    seen.add(file.path)
    const category = trimmed(file.category)
    const title = trimmed(file.title)
    const common = {
      file,
      path: file.path,
      category,
      width: positive(file.width),
      height: positive(file.height),
    }
    if (id === 'dharmx') {
      out.push({
        ...common,
        title: title ? capitalize(title) : titleOfName(file.path),
        tags: category ? [category] : [],
      })
    } else {
      const preview = trimmed(file.preview)
      out.push({
        ...common,
        title: title ?? titleOfName(file.path),
        tone: trimmed(file.tone),
        color: trimmed(file.color),
        tags: (file.tags ?? []).flatMap((tag) => trimmed(tag) ?? []),
        preview: preview && isSafePath(preview) ? preview : undefined,
      })
    }
  }
  return out
}

/**
 * Whether `entry` matches `query`: every search word in its title, path,
 * category or tags, and each known filter (category, tone, colour, at least a
 * resolution). Other filter keys are ignored.
 */
function matches(entry: Listed, query: BrowseQuery): boolean {
  const words = query.search?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
  const haystack = [entry.title, entry.path, entry.category ?? '', ...entry.tags]
    .join(' ')
    .toLowerCase()
  if (!words.every((word) => haystack.includes(word))) return false
  for (const [key, values] of Object.entries(query.filters ?? {})) {
    if (values.length === 0) continue
    const wanted = new Set(values.map((value) => value.toLowerCase()))
    const has = (value: string | undefined) =>
      value !== undefined && wanted.has(value.toLowerCase())
    if (key === 'category' && !has(entry.category)) return false
    if (key === 'tone' && !has(entry.tone)) return false
    if (key === 'color' && !has(entry.color)) return false
    if (key === 'resolution') {
      const sizes = values.flatMap((value) => {
        const match = /^(\d+)\s*x\s*(\d+)$/i.exec(value.trim())
        return match ? [{ width: Number(match[1]), height: Number(match[2]) }] : []
      })
      const { width = 0, height = 0 } = entry
      if (sizes.length > 0 && !sizes.some((size) => width >= size.width && height >= size.height)) {
        return false
      }
    }
  }
  return true
}

const pixelsOf = (entry: Listed) => (entry.width ?? 0) * (entry.height ?? 0)

/** `query`'s results in order: by title, largest first, or the index's own order for any other sort. */
function results(entries: readonly Listed[], query: BrowseQuery): Listed[] {
  const found = entries.filter((entry) => matches(entry, query))
  if (query.sort === 'title') return found.toSorted((a, b) => a.title.localeCompare(b.title))
  if (query.sort === 'resolution') return found.toSorted((a, b) => pixelsOf(b) - pixelsOf(a))
  return found
}

/** What the Browse page shows for `entry`, but for its preview, which is checked on its own. */
const remoteItem = (id: IndexCatalogId, entry: Listed): Omit<RemoteItem, 'previewUrl'> => ({
  id: entry.path,
  kind: 'image',
  type: 'image',
  title: entry.title,
  author: id,
  tags: entry.tags,
  resolution: { width: entry.width ?? 0, height: entry.height ?? 0 },
})

const withoutPreview = ({ previewUrl, ...item }: RemoteItem) => {
  expect(previewUrl).toMatch(/^https:\/\//)
  return item
}

/** Browses every page of `query`, checking each, and answers the items in order. */
async function walk(
  browse: (query: BrowseQuery) => Promise<{
    items: RemoteItem[]
    nextCursor?: string
    total?: number
    pageSize?: number
  }>,
  query: BrowseQuery,
  total: number,
): Promise<RemoteItem[]> {
  const seen: RemoteItem[] = []
  let cursor: string | undefined
  for (let pages = 0; ; pages++) {
    expect(pages).toBeLessThanOrEqual(Math.ceil(total / INDEX_CATALOG_PAGE_SIZE))
    const page = await browse({ ...query, cursor })
    expect(page.items.length).toBeLessThanOrEqual(INDEX_CATALOG_PAGE_SIZE)
    expect(page.pageSize).toBe(INDEX_CATALOG_PAGE_SIZE)
    expect(page.total).toBe(total)
    seen.push(...page.items)
    cursor = page.nextCursor
    if (!cursor) return seen
  }
}

/** Filter options for `values`, each once, by label. */
const optionsOf = (values: Iterable<string>) =>
  [...new Set(values)]
    .map((value) => ({ label: capitalize(value), value }))
    .toSorted((a, b) => a.label.localeCompare(b.label))

/** The controls the index gives: its sorts, the filters it has values for, All wallpapers and its 12 biggest categories. */
function controlsOf(entries: readonly Listed[]): RemoteControls {
  const counts = new Map<string, number>()
  for (const entry of entries) {
    if (entry.category) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1)
  }
  const filters = [
    { key: 'category', label: 'Category', multi: true, options: optionsOf(counts.keys()) },
    {
      key: 'tone',
      label: 'Tone',
      multi: true,
      options: optionsOf(entries.flatMap((entry) => entry.tone ?? [])),
    },
    {
      key: 'color',
      label: 'Colour',
      multi: true,
      options: optionsOf(entries.flatMap((entry) => entry.color ?? [])),
    },
  ].filter((filter) => filter.options.length > 0)
  return {
    sorts: [
      { label: 'Default order', value: 'index' },
      { label: 'Title', value: 'title' },
      { label: 'Largest first', value: 'resolution' },
    ],
    filters: [
      ...filters,
      {
        key: 'resolution',
        label: 'Resolution',
        multi: true,
        options: [
          { label: '1920 x 1080 or larger', value: '1920x1080' },
          { label: '2560 x 1440 or larger', value: '2560x1440' },
          { label: '3840 x 2160 or larger', value: '3840x2160' },
        ],
      },
    ],
    sections: [
      { id: 'all', title: 'All wallpapers', query: { sort: 'index' } },
      ...[...counts]
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([slug]) => ({
          id: `category:${slug}`,
          title: capitalize(slug),
          query: { filters: { category: [slug] } },
        })),
    ],
  }
}

/** A filter value the index has, or one another remote's controls left behind. */
const browseQuery = fc.record(
  {
    search: fc.constantFrom(
      'anime',
      ' DARK ',
      'léa',
      '日本',
      'statue wings',
      '   ',
      'zz-none',
      '.jpg',
    ),
    sort: fc.constantFrom('index', 'title', 'resolution', 'toplist', 'newest'),
    filters: fc.record(
      {
        category: fc.subarray(['anime', 'Nature', 'omarchy', '日本', 'scene']),
        tone: fc.subarray(['dark', 'Light', 'grey']),
        color: fc.subarray(['blue', 'purple', '#660000']),
        resolution: fc.subarray(['1920x1080', '2560 x 1440', '3840x2160', 'huge']),
        // Left behind by Steam's and Wallhaven's controls
        ageRating: fc.subarray(['g', 'pg13']),
        ratio: fc.subarray(['16x9']),
      },
      { requiredKeys: [] },
    ),
  },
  { requiredKeys: [] },
)

/** The file the fake serves at `file`: the first `id`'s index lists there, which a path listed twice need not be. */
const servedFile = (id: IndexCatalogId, file: string): FakeCatalogFile => {
  const served = fake.served(id, file)
  if (!served) throw new Error(`The fake serves nothing at ${file}`)
  return served
}

const servedBytes = (id: IndexCatalogId, file: string) =>
  fake.imageBytes(servedFile(id, file), file)

/** A dharmx file in its category folder. */
const dharmxFile = (filePath: string, type?: string): FakeCatalogFile => ({
  path: filePath,
  category: filePath.split('/')[0],
  type,
  pixels: { width: 1920, height: 1080 },
  size: 64,
})

// ── The Browse page ────────────────────────────────────────────────────────

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)

describe('the Browse page', () => {
  it('lists dharmx and bjarneo after Steam and Wallhaven, with All wallpapers before the index arrives, then its categories', async () => {
    forgetEverything()
    fake.dharmx.files = [
      { path: 'anime/a.jpg', category: 'anime', pixels: { width: 1, height: 1 }, size: 40 },
      { path: 'nature/b.png', category: 'nature', pixels: { width: 1, height: 1 }, size: 40 },
      { path: 'anime/c.gif', category: 'anime', pixels: { width: 1, height: 1 }, size: 40 },
    ]
    const { remote, announced } = await launchRemotes()
    expect(await remote('remote.list', undefined)).toEqual([
      'steam',
      'wallhaven',
      'dharmx',
      'bjarneo',
    ])
    expect(await remote('remote.status', { remote: 'dharmx' })).toEqual({
      state: 'ready',
      downloads: [],
    })

    // Before the index: the sorts, the resolution filter and All wallpapers
    expect(await remote('remote.controls', { remote: 'dharmx' })).toEqual(controlsOf([]))
    await waitFor(
      () => announced,
      (keys) => keys.includes('remote.controls'),
    )
    expect(await remote('remote.controls', { remote: 'dharmx' })).toEqual(
      controlsOf(listed('dharmx', fake.dharmx.files)),
    )
    expect(fake.dharmx.indexCalls).toEqual([{ conditional: false, status: 200 }])
    expect(fake.bjarneo.indexCalls).toEqual([])
    expect(fake.imageCalls).toEqual([])
  })

  it(
    'walks every page of a search to exactly the images the index lists that match, 48 at most a page, each once, in order',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId.chain((id) => fc.tuple(fc.constant(id), fakeFiles(id, { maxLength: 130 }))),
          browseQuery,
          async ([id, files], query) => {
            forgetEverything()
            fake.reset()
            fake.catalog(id).files = files
            const { remote } = await launchRemotes()
            const entries = listed(id, files)
            if (entries.length === 0) {
              await expect(remote('remote.browse', { remote: id, query })).rejects.toMatchObject({
                _tag: 'RemoteUnavailable',
                message: noImages(id),
              })
              return
            }
            const want = results(entries, query).map((entry) => remoteItem(id, entry))
            const seen = await walk(
              (next) => remote('remote.browse', { remote: id, query: next }),
              query,
              want.length,
            )
            expect(seen.map(withoutPreview)).toEqual(want)

            // The page number the Browse page's numbered pages send; a cursor it can't read is the first page
            const pages = Math.max(1, Math.ceil(want.length / INDEX_CATALOG_PAGE_SIZE))
            const junk = await remote('remote.browse', {
              remote: id,
              query: { ...query, cursor: 'not a cursor' },
            })
            expect(junk.items.map(withoutPreview)).toEqual(want.slice(0, INDEX_CATALOG_PAGE_SIZE))
            for (const page of [1, pages, pages + 1]) {
              const answer = await remote('remote.browse', {
                remote: id,
                query: { ...query, cursor: encodeWorkshopCursor(page) },
              })
              const from = (page - 1) * INDEX_CATALOG_PAGE_SIZE
              expect(answer.items.map(withoutPreview)).toEqual(
                want.slice(from, from + INDEX_CATALOG_PAGE_SIZE),
              )
            }
            // One index read for the whole walk
            expect(fake.catalog(id).indexCalls).toEqual([{ conditional: false, status: 200 }])
          },
        ),
        params(30),
      )
    },
    timeout(60_000),
  )

  it(
    'draws its filters and home sections from the index, and fills each section with at most its limit',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId.chain((id) =>
            fc.tuple(fc.constant(id), fakeFiles(id, { minLength: 1, maxLength: 80 })),
          ),
          fc.integer({ min: 1, max: 60 }),
          async ([id, files], limit) => {
            const entries = listed(id, files)
            fc.pre(entries.length > 0)
            forgetEverything()
            fake.reset()
            fake.catalog(id).files = files
            const { remote } = await launchRemotes()
            await remote('remote.browse', { remote: id, query: { limit: 1 } })
            const controls = await remote('remote.controls', { remote: id })
            expect(controls).toEqual(controlsOf(entries))

            for (const section of controls.sections) {
              const page = await remote('remote.browse', {
                remote: id,
                query: { ...section.query, limit },
              })
              const want = results(entries, section.query)
              expect(page.items.map(withoutPreview)).toEqual(
                want.slice(0, limit).map((entry) => remoteItem(id, entry)),
              )
              expect(page.nextCursor).toBeUndefined()
              expect(page.total).toBe(want.length)
            }
          },
        ),
        params(20),
      )
    },
    timeout(60_000),
  )

  it(
    "shows each item's preview without loading a full image: bjarneo's own, dharmx's resized by wsrv.nl",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId.chain((id) =>
            fc.tuple(fc.constant(id), fakeFiles(id, { minLength: 1, maxLength: 20 })),
          ),
          async ([id, files]) => {
            const entries = listed(id, files)
            fc.pre(entries.length > 0)
            forgetEverything()
            fake.reset()
            fake.catalog(id).files = files
            const { remote } = await launchRemotes()
            const page = await remote('remote.browse', { remote: id, query: {} })
            // Browsing asks for the index only
            expect(fake.imageCalls).toEqual([])

            for (const [index, item] of page.items.entries()) {
              const entry = entries[index]
              const url = new URL(item.previewUrl ?? 'https://none.invalid/')
              let source = url
              if (entry.preview) {
                // bjarneo's 1024 px preview, served beside its images
                expect(url.hostname).toBe('wallpapers.hel1.your-objectstorage.com')
              } else {
                expect(`${url.origin}${url.pathname}`).toBe('https://wsrv.nl/')
                expect(url.searchParams.get('w')).toBe(String(INDEX_CATALOG_PREVIEW_WIDTH))
                expect(url.searchParams.get('output')).toBe('jpg')
                source = new URL(`https://${url.searchParams.get('url')}`)
                expect(source.hostname).toBe(
                  id === 'dharmx'
                    ? 'raw.githubusercontent.com'
                    : 'wallpapers.hel1.your-objectstorage.com',
                )
              }
              // What the preview names is this image (or its preview), wherever the catalog keeps it
              const bytes = Buffer.from(await (await fetch(source)).arrayBuffer())
              expect(bytes.equals(servedBytes(id, entry.preview ?? entry.path))).toBe(true)
            }
            // Tests never reach the proxy
            const proxied = page.items.find((item) =>
              item.previewUrl?.startsWith('https://wsrv.nl/'),
            )
            if (proxied) {
              await expect(fetch(proxied.previewUrl ?? '')).rejects.toThrow(/not reachable/)
            }
          },
        ),
        params(10),
      )
    },
    timeout(60_000),
  )

  it('lists GIFs and WebP, and leaves out MP4s and anything the image renderer cannot show', async () => {
    forgetEverything()
    fake.dharmx.files = [
      dharmxFile('animated/cat.gif', 'image'),
      dharmxFile('animated/train.mp4', 'video'),
      dharmxFile('animated/train-still.jpg', 'video'),
      dharmxFile('abstract/swirl.webp', 'image'),
      dharmxFile('abstract/notes.txt'),
      dharmxFile('abstract/blindfold.png', 'image'),
      dharmxFile('abstract/old.BMP'),
    ]
    const { remote } = await launchRemotes()
    const page = await remote('remote.browse', { remote: 'dharmx', query: {} })
    expect(page.items.map((item) => item.id)).toEqual([
      'animated/cat.gif',
      'abstract/swirl.webp',
      'abstract/blindfold.png',
      'abstract/old.BMP',
    ])
    expect(page.items.every((item) => item.kind === 'image')).toBe(true)
  })
})

// ── The index over time: the saved copy, ETags and outages ─────────────────

/** Catalog files every reader lists: `count` images, plus one per change. */
const simpleFiles = (count: number, version: number): FakeCatalogFile[] => [
  ...Array.from({ length: count }, (_, index) => ({
    path: `anime/image ${index}.jpg`,
    category: 'anime',
    pixels: { width: 1920, height: 1080 },
    size: 40,
  })),
  ...Array.from({ length: version }, (_, index) => ({
    path: `nature/change ${index}.png`,
    category: 'nature',
    pixels: { width: 1920, height: 1080 },
    size: 40,
  })),
]

type Step =
  | { kind: 'browse'; together: number }
  | { kind: 'wait'; ms: number }
  | { kind: 'change' }
  | { kind: 'relaunch' }

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ kind: fc.constant('browse'), together: fc.integer({ min: 1, max: 4 }) }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('wait'),
      ms: fc.oneof(
        fc.nat(INDEX_CATALOG_TTL_MS * 1.5),
        fc.constantFrom(INDEX_CATALOG_TTL_MS - 1, INDEX_CATALOG_TTL_MS),
      ),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('change') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('relaunch') }) },
)

/** An index request that fails, and what the catalog then says. */
const failure = (id: IndexCatalogId) =>
  fc.constantFrom<[FakeTrouble, string][]>(
    [{ kind: 'drop' }, unreachable(id)],
    [{ kind: 'hang' }, unreachable(id)],
    [{ kind: 'stall' }, unreachable(id)],
    [{ kind: 'status', status: 429 }, serverDown(id, 429)],
    [{ kind: 'status', status: 500 }, serverDown(id, 500)],
    [{ kind: 'status', status: 503 }, serverDown(id, 503)],
    [{ kind: 'status', status: 404 }, listAnswered(id, 404)],
    [{ kind: 'bad-json' }, noImages(id)],
    [{ kind: 'wrong-shape' }, noImages(id)],
    [{ kind: 'empty' }, noImages(id)],
  )

describe('the index over time', () => {
  it(
    'reads the index once, keeps it for 30 minutes across relaunches, then checks it with its ETag and takes any change, announcing its controls',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId,
          fc.integer({ min: 1, max: 60 }),
          fc.array(step, { maxLength: 25 }),
          async (id, count, steps) => {
            fake.reset()
            const indexes = path.join(env.root, 'clocked-indexes')
            fs.rmSync(indexes, { recursive: true, force: true })
            let version = 0
            fake.catalog(id).files = simpleFiles(count, version)
            let { remote, clock, events } = await clockedRemote(id, { indexes })

            // The model: the copy the remote has (memory, else disk), and the version it holds
            let held: { checkedAt: number; version: number } | null = null
            const calls: { conditional: boolean; status: number }[] = []
            // Whether this launch has the index in memory, and how often it announced its controls
            let loaded = false
            let announced = 0

            for (const next of steps) {
              if (next.kind === 'wait') {
                await clock.advance(next.ms)
              } else if (next.kind === 'change') {
                version++
                fake.catalog(id).files = simpleFiles(count, version)
              } else if (next.kind === 'relaunch') {
                const now = clock.now
                await quitPrevious()
                ;({ remote, clock, events } = await clockedRemote(id, { indexes, now }))
                loaded = false
                announced = 0
              } else {
                // The controls change when the index arrives in memory, or a changed one does
                let changed = !loaded
                if (!held || clock.now - held.checkedAt >= INDEX_CATALOG_TTL_MS) {
                  const same = held?.version === version
                  calls.push({ conditional: held !== null, status: same ? 304 : 200 })
                  held = { checkedAt: clock.now, version }
                  changed ||= !same
                }
                loaded = true
                if (changed) announced++
                const pages = await remote.browseAll(
                  Array.from({ length: next.together }, () => ({ limit: 1 })),
                )
                for (const page of pages) expect(page.total).toBe(count + held.version)
                expect(fake.catalog(id).indexCalls).toEqual(calls)
                expect(events.controlsAnnounced).toBe(announced)
                expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
              }
            }
          },
        ),
        params(30),
      )
    },
    timeout(60_000),
  )

  it(
    'with no saved index, is unusable for 30 s after a failure, doubling with each in a row up to 5 min, and recovers on a readable index',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId.chain((id) =>
            fc.tuple(fc.constant(id), fc.array(failure(id), { minLength: 1, maxLength: 6 })),
          ),
          async ([id, failures]) => {
            fake.reset()
            const indexes = path.join(env.root, 'clocked-indexes')
            fs.rmSync(indexes, { recursive: true, force: true })
            fake.catalog(id).files = simpleFiles(3, 0)
            const { remote, clock, events } = await clockedRemote(id, { timeoutMs: 150, indexes })

            for (const [strike, [trouble, message]] of failures.entries()) {
              fake.catalog(id).troubles.push(trouble)
              const announced = events.statusAnnounced
              const calls = fake.catalog(id).indexCalls.length
              await expect(remote.browse({}, { expire: hangs(trouble) })).rejects.toThrow(message)
              expect(fake.catalog(id).indexCalls).toHaveLength(calls + 1)
              expect(remote.status()).toEqual({ state: 'unavailable', message, downloads: [] })
              expect(events.statusAnnounced).toBeGreaterThan(announced)

              // While it lasts, nothing is asked: neither a browse nor the controls
              const lasts = Math.min(30_000 * 2 ** strike, 300_000)
              await clock.advance(lasts - 1)
              await expect(remote.browse({ search: 'x' })).rejects.toThrow(message)
              expect(remote.controls.sections.map((section) => section.id)).toEqual(['all'])
              expect(fake.catalog(id).indexCalls).toHaveLength(calls + 1)
              expect(remote.status().state).toBe('unavailable')
              await clock.advance(1)
              expect(remote.status().state).toBe('ready')
            }

            // A readable index ends the outage and is browsed
            expect((await remote.browse({})).total).toBe(3)
            expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
            expect(events.controlsAnnounced).toBe(1)
          },
        ),
        params(12),
      )
    },
    timeout(90_000),
  )

  it(
    'with a saved index, keeps browsing it through any failure, and checks again only once the outage is over',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId.chain((id) =>
            fc.tuple(fc.constant(id), fc.array(failure(id), { minLength: 1, maxLength: 4 })),
          ),
          fc.boolean(),
          async ([id, failures], relaunch) => {
            fake.reset()
            const indexes = path.join(env.root, 'clocked-indexes')
            fs.rmSync(indexes, { recursive: true, force: true })
            fake.catalog(id).files = simpleFiles(5, 0)
            let { remote, clock } = await clockedRemote(id, { timeoutMs: 150, indexes })
            expect((await remote.browse({})).total).toBe(5)

            for (const [strike, [trouble]] of failures.entries()) {
              await clock.advance(INDEX_CATALOG_TTL_MS)
              if (relaunch) {
                const now = clock.now
                await quitPrevious()
                ;({ remote, clock } = await clockedRemote(id, { timeoutMs: 150, indexes, now }))
              }
              fake.catalog(id).troubles.push(trouble)
              const calls = fake.catalog(id).indexCalls.length
              // The saved copy answers, and the catalog stays usable
              expect((await remote.browse({}, { expire: hangs(trouble) })).total).toBe(5)
              expect(fake.catalog(id).indexCalls).toHaveLength(calls + 1)
              expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
              // A relaunch forgets the failures before
              const lasts = Math.min(30_000 * 2 ** (relaunch ? 0 : strike), 300_000)
              await clock.advance(lasts - 1)
              expect((await remote.browse({ search: 'image' })).total).toBe(5)
              expect(fake.catalog(id).indexCalls).toHaveLength(calls + 1)
              await clock.advance(1)
              if (strike < failures.length - 1) continue
              // Over: the next browse checks with the ETag, and nothing changed
              expect((await remote.browse({})).total).toBe(5)
              expect(fake.catalog(id).indexCalls.at(-1)).toEqual({ conditional: true, status: 304 })
            }
          },
        ),
        params(10),
      )
    },
    timeout(90_000),
  )

  it(
    "keeps a 35 MB index like bjarneo's as a small copy, and browses it",
    async () => {
      fake.reset()
      const indexes = path.join(env.root, 'clocked-indexes')
      fs.rmSync(indexes, { recursive: true, force: true })
      const tones = ['dark', 'light']
      const colors = [
        'blue',
        'red',
        'green',
        'gray',
        'purple',
        'orange',
        'yellow',
        'black',
        'white',
      ]
      fake.bjarneo.files = Array.from({ length: 3088 }, (_, index) => {
        const tone = tones[index % 2]
        const color = colors[index % colors.length]
        const name = `${3840 + index}x2160_omarchy_glass-sphere-${index}.jpg`
        return {
          path: `${tone}/${color}/${name}`,
          title: `Glass Sphere ${index}`,
          category: 'omarchy',
          tone,
          color,
          tags: [tone, color, 'omarchy', 'glass', 'sphere'],
          width: 3840 + index,
          height: 2160,
          bytes: 758_452,
          preview: `cache/medium/${tone}/${color}/${name}`,
          pixels: { width: 3840, height: 2160 },
          size: 64,
        }
      })
      // The generated colour themes are 93% of the real file
      fake.bjarneo.padding = 11_000
      const served = Buffer.byteLength(fake.index('bjarneo').body)
      expect(served).toBeGreaterThan(34_000_000)

      const { remote } = await clockedRemote('bjarneo', { indexes })
      const page = await remote.browse({ filters: { tone: ['light'], color: ['red'] } })
      expect(page.total).toBe(
        fake.bjarneo.files.filter((file) => file.path.startsWith('light/red/')).length,
      )
      expect((await remote.browse({ sort: 'resolution', limit: 1 })).items[0].id).toBe(
        fake.bjarneo.files.at(-1)?.path,
      )
      const saved = fs.statSync(path.join(indexes, 'bjarneo.json')).size
      expect(saved).toBeLessThan(2_000_000)
      expect(saved * 15).toBeLessThan(served)
    },
    timeout(60_000),
  )
})

// ── Downloads and the library ──────────────────────────────────────────────

/** The library wallpaper a finished download of `entry` must be, but for when it was added. */
const libraryWallpaper = (id: IndexCatalogId, entry: Listed): Omit<Wallpaper, 'dateAdded'> => {
  const file = path.join(DOWNLOADS(id), ...entry.path.split('/'))
  return {
    id: entry.path,
    provider: id,
    kind: 'image',
    type: 'image',
    title: entry.title,
    author: id,
    thumbnail: file,
    // The index's size when it gives both, else the image's own
    resolution:
      entry.width && entry.height
        ? { width: entry.width, height: entry.height }
        : servedFile(id, entry.path).pixels,
    fileSize: servedBytes(id, entry.path).length,
    tags: [...new Set([...(entry.category ? [entry.category] : []), ...entry.tags])],
    installed: true,
    path: file,
  }
}

/** Every file under `folder`, as paths relative to it. */
const filesUnder = (folder: string): string[] =>
  fs.existsSync(folder)
    ? fs
        .readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .filter((file) => fs.statSync(path.join(folder, file)).isFile())
        .toSorted()
    : []

/** Where `entry`'s image is fetched from: bjarneo's object storage, or dharmx's repository. */
const fetchedAs = (id: IndexCatalogId, entry: Listed) => `${id}:${entry.path}`

describe('downloads', () => {
  it(
    'downloads the chosen images to their path in the catalog, with what the index says, lists them in the library, and removes the ones taken out',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId.chain((id) =>
            fc.tuple(fc.constant(id), fakeFiles(id, { minLength: 1, maxLength: 8 })),
          ),
          fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
          async ([id, files], removing) => {
            const entries = listed(id, files)
            fc.pre(entries.length > 0)
            forgetEverything()
            fake.reset()
            fake.catalog(id).files = files
            const s = await launchApp()
            // The Browse page has read the index before anything is downloaded
            await s.remote('remote.browse', { remote: id, query: { limit: 1 } })

            const answers = await Promise.all(
              entries.map((entry) =>
                s.remote('remote.mutate', {
                  remote: id,
                  action: { kind: 'download', id: entry.path },
                }),
              ),
            )
            expect(answers).toEqual(entries.map(() => ({ success: true })))
            expect((await s.remote('remote.status', { remote: id })).downloads).toEqual([])
            expect(fake.imageCalls.toSorted()).toEqual(
              entries.map((entry) => fetchedAs(id, entry)).toSorted(),
            )
            expect(filesUnder(DOWNLOADS(id))).toEqual(
              entries
                .flatMap((entry) => [
                  path.join(...entry.path.split('/')),
                  path.join(INDEX_CATALOG_META_FOLDER, ...`${entry.path}.json`.split('/')),
                ])
                .toSorted(),
            )
            for (const entry of entries) {
              const image = path.join(DOWNLOADS(id), ...entry.path.split('/'))
              expect(fs.readFileSync(image).equals(servedBytes(id, entry.path))).toBe(true)
            }
            expect(await s.library(id)).toEqual(
              entries.map((entry) => libraryWallpaper(id, entry)).toSorted(byId),
            )
            expect(
              (
                await s.app.sql<{ id: string }>(
                  'SELECT id FROM wallpapers WHERE provider = ? AND on_disk = 1',
                  [id],
                )
              )
                .map((row) => row.id)
                .toSorted(),
            ).toEqual(entries.map((entry) => `${id}:${entry.path}`).toSorted())

            // A second download of one already there asks for nothing
            expect(
              await s.remote('remote.mutate', {
                remote: id,
                action: { kind: 'download', id: entries[0].path },
              }),
            ).toEqual({ success: true })
            expect(fake.imageCalls).toHaveLength(entries.length)

            const removed = entries.filter((_, index) => removing[index])
            for (const entry of removed) {
              expect(await s.wallpaper('wallpaper.remove', { id: `${id}:${entry.path}` })).toEqual({
                success: true,
              })
            }
            const kept = entries.filter((_, index) => !removing[index])
            expect(await s.library(id)).toEqual(
              kept.map((entry) => libraryWallpaper(id, entry)).toSorted(byId),
            )
            expect(
              filesUnder(DOWNLOADS(id)).filter(
                (file) => !file.startsWith(INDEX_CATALOG_META_FOLDER),
              ),
            ).toEqual(kept.map((entry) => path.join(...entry.path.split('/'))).toSorted())
          },
        ),
        params(8),
      )
    },
    timeout(120_000),
  )

  it(
    'shows progress, keeps an unfinished download out of the library, and announces it once it lands',
    async () => {
      forgetEverything()
      const file: FakeCatalogFile = {
        path: 'light/red/statue wings.jpg',
        title: 'A Statue of a Woman with Wings',
        category: 'abstract',
        tone: 'light',
        color: 'red',
        tags: ['statue', 'wings'],
        width: 1920,
        height: 1080,
        bytes: 40_000,
        pixels: { width: 1920, height: 1080 },
        size: 40_000,
      }
      fake.bjarneo.files = [file]
      const [entry] = listed('bjarneo', [file])
      const s = await launchApp()
      await s.remote('remote.browse', { remote: 'bjarneo', query: {} })
      expect(await s.library('bjarneo')).toEqual([])
      const status = () => s.remote('remote.status', { remote: 'bjarneo' })

      fake.holdImages()
      const download = s.remote('remote.mutate', {
        remote: 'bjarneo',
        action: { kind: 'download', id: file.path },
      })
      await waitFor(status, (now) => now.downloads[0]?.current === 20_000)
      expect((await status()).downloads).toEqual([
        { id: file.path, current: 20_000, total: 40_000 },
      ])
      expect(await s.library('bjarneo')).toEqual([])
      expect(s.announced).toContain('remote.status')
      // The part file's own change settles before the download lands
      await new Promise((resolve) => setTimeout(resolve, 800))

      const before = s.announced.filter((key) => key === 'wallpaper.getWallpapers').length
      fake.release()
      expect(await download).toEqual({ success: true })
      await waitFor(
        () => s.announced.filter((key) => key === 'wallpaper.getWallpapers').length,
        (count) => count > before,
      )
      // The provider's watcher dropped its scan: no refresh is needed to see the download
      expect(await s.library('bjarneo', false)).toEqual([libraryWallpaper('bjarneo', entry)])
    },
    timeout(20_000),
  )

  it('stops a download taken back before it finishes, leaving nothing behind', async () => {
    forgetEverything()
    const file: FakeCatalogFile = {
      path: 'anime/beach.png',
      category: 'anime',
      pixels: { width: 1920, height: 1080 },
      size: 40_000,
    }
    fake.dharmx.files = [file]
    const s = await launchApp()
    const status = () => s.remote('remote.status', { remote: 'dharmx' })

    fake.holdImages()
    const download = s.remote('remote.mutate', {
      remote: 'dharmx',
      action: { kind: 'download', id: file.path },
    })
    await waitFor(status, (now) => now.downloads[0]?.current === 20_000)
    expect(
      await s.remote('remote.mutate', {
        remote: 'dharmx',
        action: { kind: 'remove', id: file.path },
      }),
    ).toEqual({ success: true })
    expect(await download).toEqual({ success: true })
    expect((await status()).downloads).toEqual([])
    expect(filesUnder(DOWNLOADS('dharmx'))).toEqual([])
    expect(await s.library('dharmx')).toEqual([])
  })

  it(
    'says why a download failed, stalled ones included, and leaves nothing behind',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          catalogId,
          fc.constantFrom<FakeImageFailure[]>('status', 'missing', 'drop', 'stall'),
          async (id, breaks) => {
            fake.reset()
            const folder = path.join(env.root, 'clocked-downloads', id)
            fs.rmSync(folder, { recursive: true, force: true })
            const file: FakeCatalogFile = {
              path: id === 'dharmx' ? 'anime/beach.png' : 'dark/blue/sphere.jpg',
              category: 'anime',
              pixels: { width: 1920, height: 1080 },
              size: 30_000,
            }
            fake.catalog(id).files = [file]
            fake.failingImages.set(`${id}:${file.path}`, breaks)
            const { remote } = await clockedRemote(id, { timeoutMs: 200 })
            await remote.browse({})

            const result = await remote.mutate(
              { kind: 'download', id: file.path },
              { expire: breaks === 'stall' },
            )
            const error = {
              // A server error starts an outage; the saved index still browses
              status: serverDown(id, 503),
              missing: `Downloading from ${id} failed: the server answered HTTP 404`,
              // Dropped before the answer, the catalog can't be reached; during it, the download failed
              drop: expect.stringMatching(
                new RegExp(`^(Downloading from ${id} failed: .|${id} can't be reached)`),
              ),
              stall: `Downloading from ${id} failed: it stopped sending the image`,
            }[breaks]
            expect(result).toEqual({ success: false, error })
            expect(filesUnder(folder)).toEqual([])
            expect(remote.status()).toEqual({ state: 'ready', downloads: [] })
          },
        ),
        params(12),
      )
    },
    timeout(60_000),
  )

  it(
    'refuses an id that is not an image the catalog could list, without asking it, and one not downloaded',
    async () => {
      const s = await launchRemotes()
      await fc.assert(
        fc.asyncProperty(
          catalogId,
          fc.oneof(
            fc.constantFrom('', 'anime', 'anime/clip.mp4', 'anime/notes.txt', 'abstract/logo.svg'),
            unsafePath('anime/beach.jpg'),
            fc.string().filter((id) => !isSafePath(id) || !isShownImage(id)),
          ),
          fc.constantFrom('download' as const, 'remove' as const),
          async (id, wallpaper, kind) => {
            expect(
              await s.remote('remote.mutate', { remote: id, action: { kind, id: wallpaper } }),
            ).toEqual({ success: false, error: `Not an image in ${id}'s catalog` })
          },
        ),
        params(40),
      )
      expect(fake.imageCalls).toEqual([])
      expect(fake.dharmx.indexCalls).toEqual([])
      expect(fake.bjarneo.indexCalls).toEqual([])
      expect(
        await s.remote('remote.mutate', {
          remote: 'bjarneo',
          action: { kind: 'remove', id: 'dark/blue/not-here.jpg' },
        }),
      ).toEqual({ success: false, error: 'This wallpaper is not downloaded' })
    },
    timeout(30_000),
  )

  it(
    'refuses folder actions: the app manages the download folder',
    async () => {
      const s = await launchApp()
      await fc.assert(
        fc.asyncProperty(
          catalogId,
          fc.constantFrom('add-folder' as const, 'remove-folder' as const),
          fc.oneof(fc.constant(env.home), fc.string({ minLength: 1 })),
          async (id, kind, folder) => {
            expect(
              await s.provider('provider.mutate', { provider: id, action: { kind, path: folder } }),
            ).toEqual({
              success: false,
              error: `${id} downloads into a folder the app manages; none can be added or removed`,
            })
          },
        ),
        params(20),
      )
    },
    timeout(30_000),
  )

  it(
    'is unavailable, saying why, while a file stands where its download folder goes, and watches the folder again once it is made',
    async () => {
      forgetEverything()
      const file: FakeCatalogFile = {
        path: 'dark/blue/after the rain.jpg',
        category: 'abstract',
        pixels: { width: 1920, height: 1080 },
        size: 4_000,
      }
      fake.bjarneo.files = [file]
      const [entry] = listed('bjarneo', [file])
      const s = await launchApp()
      expect(await s.library('bjarneo')).toEqual([])
      const announcements = () =>
        s.announced.filter((key) => key === 'wallpaper.getWallpapers').length
      const status = async (id: IndexCatalogId) => {
        const { providers } = await s.wallpaper('wallpaper.getWallpapers')
        return providers.find((provider) => provider.id === id)?.built?.status
      }

      // The folder is swapped for a file while the provider watches it
      const before = announcements()
      fs.rmSync(DOWNLOADS('bjarneo'), { recursive: true, force: true })
      fs.writeFileSync(DOWNLOADS('bjarneo'), 'a file in the way')
      await waitFor(announcements, (count) => count > before)
      expect(await s.library('bjarneo')).toEqual([])
      expect(await status('bjarneo')).toEqual({
        state: 'unavailable',
        message: expect.stringContaining('Cannot make the download folder'),
      })
      expect(await status('dharmx')).toEqual({ state: 'ready' })

      // Once the file goes, the next scan makes the folder again and watches it
      fs.rmSync(DOWNLOADS('bjarneo'), { force: true })
      expect(await s.library('bjarneo')).toEqual([])
      expect(await status('bjarneo')).toEqual({ state: 'ready' })
      await s.remote('remote.browse', { remote: 'bjarneo', query: {} })
      expect(
        await s.remote('remote.mutate', {
          remote: 'bjarneo',
          action: { kind: 'download', id: file.path },
        }),
      ).toEqual({ success: true })
      // No refresh: the watcher on the new folder drops the scan
      await waitFor(
        () => s.library('bjarneo', false),
        (library) => library.length === 1,
        { timeoutMs: 5000 },
      )
      expect(await s.library('bjarneo', false)).toEqual([libraryWallpaper('bjarneo', entry)])
    },
    timeout(20_000),
  )

  it('lists an image put in the folder by hand by its name and its own size, and skips hidden files', async () => {
    forgetEverything()
    const s = await launchApp()
    const folder = DOWNLOADS('dharmx')
    const file: FakeCatalogFile = {
      path: 'nature/a_hill-at_dawn.png',
      pixels: { width: 2560, height: 1440 },
      size: 64,
    }
    fs.mkdirSync(path.join(folder, 'nature', '.cache'), { recursive: true })
    fs.writeFileSync(path.join(folder, 'nature', 'a_hill-at_dawn.png'), fake.imageBytes(file))
    fs.writeFileSync(path.join(folder, 'nature', '.next.png.part'), fake.imageBytes(file))
    fs.writeFileSync(path.join(folder, 'nature', '.cache', 'thumb.png'), fake.imageBytes(file))
    fs.writeFileSync(path.join(folder, 'nature', 'clip.mp4'), 'not an image')
    expect(await s.library('dharmx')).toEqual([
      {
        id: 'nature/a_hill-at_dawn.png',
        provider: 'dharmx',
        kind: 'image',
        type: 'image',
        title: 'a_hill-at_dawn',
        author: 'dharmx',
        thumbnail: path.join(folder, 'nature', 'a_hill-at_dawn.png'),
        resolution: { width: 2560, height: 1440 },
        fileSize: 64,
        tags: [],
        installed: true,
        path: path.join(folder, 'nature', 'a_hill-at_dawn.png'),
      },
    ])
  })

  it(
    'shows a download with swaybg, by its file and its catalog id',
    async () => {
      forgetEverything()
      const file: FakeCatalogFile = {
        path: 'light/red/statue wings.jpg',
        title: 'Statue',
        tone: 'light',
        color: 'red',
        pixels: { width: 1920, height: 1080 },
        size: 2000,
      }
      fake.bjarneo.files = [file]
      const s = await launchApp()
      const screen = env.screen('CAT-1')
      expect(
        await s.remote('remote.mutate', {
          remote: 'bjarneo',
          action: { kind: 'download', id: file.path },
        }),
      ).toEqual({ success: true })
      const [wallpaper] = await s.library('bjarneo')
      expect(wallpaper.path).toBe(
        path.join(DOWNLOADS('bjarneo'), 'light', 'red', 'statue wings.jpg'),
      )

      expect(
        await s.wallpaper('wallpaper.setWallpaper', { backgroundId: wallpaper.path, screen }),
      ).toMatchObject({ success: true })
      const [backend] = await waitFor(
        () => env.liveBackends().filter((live) => live.args.includes(screen)),
        (live) => live.length === 1,
      )
      expect(backend.args).toEqual([
        '--output',
        screen,
        '--image',
        wallpaper.path,
        '--mode',
        'fill',
      ])
      expect(await s.app.sql('SELECT screen, wallpaper_id FROM screen_state')).toEqual([
        { screen, wallpaper_id: `bjarneo:${file.path}` },
      ])
      await s.wallpaper('wallpaper.stopWalpaper', { screen })
      await waitFor(env.liveBackends, (live) => live.length === 0)
    },
    timeout(30_000),
  )
})
