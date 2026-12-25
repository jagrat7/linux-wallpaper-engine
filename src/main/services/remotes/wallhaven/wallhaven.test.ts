import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect } from 'effect'
import fc from 'fast-check'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { BrowseQuery, RemoteItem } from '@wallpaperx/contracts/remote'
import {
  WALLHAVEN_CACHE_TTL_MS,
  WALLHAVEN_CATEGORY_OPTIONS,
  WALLHAVEN_COLOR_OPTIONS,
  WALLHAVEN_ID_PATTERN,
  WALLHAVEN_META_FOLDER,
  WALLHAVEN_PAGE_SIZE,
  WALLHAVEN_RATIO_OPTIONS,
  WALLHAVEN_RESOLUTION_OPTIONS,
  WALLHAVEN_SECTIONS,
  WALLHAVEN_SORT_OPTIONS,
} from '@wallpaperx/contracts/wallhaven'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { encodeWorkshopCursor } from '../../../../shared/utils/workshop-cursor'
import { bootApp, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { waitFor, writeFakeSwaybg } from '#test/helpers/fake-commands'
import { clockedRuntime } from '#test/helpers/test-clock'
import { createTestEnv } from '#test/helpers/test-env'
import { InvalidationService } from '../../invalidation'
import { ProviderService } from '../../providers/provider'
import {
  fakeCatalog,
  searchModel,
  startFakeWallhaven,
  thumbUrl,
  type FakeListing,
  type FakeTrouble,
  type FakeWallhaven,
} from '#test/helpers/wallhaven'

// The Wallhaven remote and provider (JAG-230, ADR 0004) against the fake
// Wallhaven in test/helpers/wallhaven.ts: a server on 127.0.0.1 that `fetch`
// reaches in place of wallhaven.cc, and that refuses every other host. Browsing
// and downloads go through the RPC routes the Browse page calls; the library
// through the providers, on the test machine's database and userData folder.
// What hangs on time (the rate limit, 429 backoff, the cache, outages) runs the
// remote on Effect's TestClock, which the test moves (test/helpers/test-clock.ts).

const env = createTestEnv()
writeFakeSwaybg(env.bin)
let fake: FakeWallhaven

beforeAll(async () => {
  fake = await startFakeWallhaven()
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

const DOWNLOADS = () => path.join(env.userData, 'downloads', 'wallhaven')

const OFFLINE = "Wallhaven can't be reached. Check your internet connection."
const RATE_LIMITED = 'Wallhaven is limiting requests. Trying again in a minute.'
const UNREADABLE = "Wallhaven sent an answer this app can't read. Trying again shortly."
const serverDown = (status: number) =>
  `Wallhaven is not answering right now (HTTP ${status}). Trying again shortly.`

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
     * The Wallhaven downloads in the library, from a fresh scan or what the
     * provider remembers, each checked to say when it was added, then without it.
     */
    library: async (fresh = true): Promise<Omit<Wallpaper, 'dateAdded'>[]> => {
      if (fresh) providers.refreshLibrary()
      const library = await app.run(providers.readLibrary({ settled: true }))
      return library
        .filter((wallpaper) => wallpaper.provider === 'wallhaven')
        .toSorted(byId)
        .map(({ dateAdded, ...wallpaper }) => {
          expect(dateAdded).toBeGreaterThan(0)
          return wallpaper
        })
    },
  }
}

/**
 * The remote on a clock the test moves. A wait it asks for, for the rate limit
 * or a backoff, jumps the clock to its end; a call times out after `timeoutMs`
 * only in a browse that `expire`s it, once it has hung that long. The default
 * is longer than any wait the remote asks for, so the two are told apart.
 */
const clockedRemote = async (timeoutMs = 61_000) => {
  const { WallhavenRemote } = await import('./wallhaven')
  const clock = await clockedRuntime({ start: 1_000_000, timeoutMs })
  disposers.push(() => clock.dispose())
  const events = { announced: 0 }
  const made = await clock.make(
    WallhavenRemote.make({
      emitStatusChange: () => {
        events.announced++
      },
      folder: () => path.join(env.root, 'clocked-downloads'),
      timeoutMs,
    }),
  )
  const remote = {
    browse: (query: BrowseQuery, options?: { expire?: boolean }) =>
      clock.run(made.browse(query), options),
    /** Browses each of `queries` at once. */
    browseAll: (queries: BrowseQuery[]) =>
      clock.run(
        Effect.all(
          queries.map((query) => made.browse(query)),
          { concurrency: 'unbounded' },
        ),
      ),
    status: () => made.status(),
  }
  return { remote, clock, events }
}

/** How long after each request the next went out. */
const gapsOf = (times: readonly number[]) =>
  times.slice(1).map((time, index) => time - times[index])

/** One wallpaper, for the tests by example. */
const LISTING: FakeListing = {
  id: '9oe8yd',
  category: 'general',
  purity: 'sfw',
  width: 3840,
  height: 2160,
  ratio: '16x9',
  colors: ['660000'],
  tags: ['Léa Pinto', 'Goat (movie)', 'digital art', 'movie poster'],
  uploader: 'jrmnt',
  source: 'https://example.invalid/art',
  extension: 'jpg',
  fileSize: 40_000,
}

const sfwListing = fakeCatalog({ minLength: 1, maxLength: 1 }).map(([listing]) => ({
  ...listing,
  purity: 'sfw' as const,
}))

// ── The Browse page ────────────────────────────────────────────────────────

/** A filter value Wallhaven lists, or one another remote's controls left behind. */
const someOf = (values: readonly string[], junk: readonly string[]) =>
  fc.uniqueArray(fc.constantFrom(...values, ...junk), { maxLength: 3 })

const browseFilters = fc.record(
  {
    category: someOf(
      WALLHAVEN_CATEGORY_OPTIONS.map((option) => option.value),
      ['scene', ''],
    ),
    resolution: someOf(
      WALLHAVEN_RESOLUTION_OPTIONS.map((option) => option.value),
      ['1920 x 1080', '7680x4320'],
    ),
    ratio: someOf(
      WALLHAVEN_RATIO_OPTIONS.map((option) => option.value),
      ['16:9', 'ultrawide'],
    ),
    color: someOf(
      WALLHAVEN_COLOR_OPTIONS.slice(0, 6).map((option) => option.value),
      ['#660000', 'red'],
    ),
    // Left behind by Steam's controls
    ageRating: fc.subarray(['g', 'pg13', 'r']),
    type: fc.subarray(['scene', 'video']),
  },
  { requiredKeys: [] },
)

const knownOf = (values: readonly string[] | undefined, options: readonly { value: string }[]) =>
  (values ?? []).filter((value) => options.some((option) => option.value === value))

/**
 * The search parameters Wallhaven must get for `query`, by the API's rules: SFW
 * only, the picked categories (all when none), one minimum resolution, any of
 * the ratios, one colour. Values Wallhaven does not list are not sent.
 */
const expectedSearch = (query: BrowseQuery) => {
  const filters = query.filters ?? {}
  const categories = knownOf(filters.category, WALLHAVEN_CATEGORY_OPTIONS)
  const expected = new URLSearchParams()
  const search = query.search?.trim()
  if (search) expected.set('q', search)
  expected.set(
    'categories',
    categories.length === 0
      ? '111'
      : WALLHAVEN_CATEGORY_OPTIONS.map((option) =>
          categories.includes(option.value) ? '1' : '0',
        ).join(''),
  )
  expected.set('purity', '100')
  const [resolution] = knownOf(filters.resolution, WALLHAVEN_RESOLUTION_OPTIONS)
  if (resolution) expected.set('atleast', resolution)
  const ratios = knownOf(filters.ratio, WALLHAVEN_RATIO_OPTIONS)
  if (ratios.length > 0) expected.set('ratios', ratios.join(','))
  const [color] = knownOf(filters.color, WALLHAVEN_COLOR_OPTIONS)
  if (color) expected.set('colors', color)
  return expected
}

/** What the Browse page must show for `listing`: the large thumbnail, never the original. */
const remoteItem = (listing: FakeListing): RemoteItem => ({
  id: listing.id,
  kind: 'image',
  type: 'image',
  title: `Wallhaven ${listing.id}`,
  author: 'Wallhaven',
  ageRating: ({ sfw: 'g', sketchy: 'pg13', nsfw: 'r' } as const)[listing.purity],
  resolution: {
    width: listing.width,
    height: listing.height,
    label: `${listing.width} x ${listing.height}`,
  },
  tags: [listing.category.charAt(0).toUpperCase() + listing.category.slice(1)],
  previewUrl: thumbUrl(listing),
})

describe('the Browse page', () => {
  it('lists Wallhaven after Steam, with its own sorts, filters and home sections, and ready', async () => {
    const { remote } = await launchRemotes()
    expect(await remote('remote.list', undefined)).toEqual([
      'steam',
      'wallhaven',
      'dharmx',
      'bjarneo',
    ])
    const controls = await remote('remote.controls', { remote: 'wallhaven' })
    expect(controls.sorts.map((sort) => sort.value)).toEqual(
      WALLHAVEN_SORT_OPTIONS.map((sort) => sort.value),
    )
    expect(controls.filters.map((filter) => [filter.key, filter.multi === true])).toEqual([
      ['category', true],
      ['resolution', false],
      ['ratio', true],
      ['color', false],
    ])
    expect(controls.sections).toEqual(WALLHAVEN_SECTIONS)
    expect(await remote('remote.status', { remote: 'wallhaven' })).toEqual({
      state: 'ready',
      downloads: [],
    })
    expect(fake.calls).toEqual([])
  })

  it(
    'walks every page of a search to exactly the SFW wallpapers it matches, 24 at most a page, each once, then stops',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fakeCatalog({ maxLength: 90 }),
          browseFilters,
          fc.option(fc.constantFrom('nature', ' SPACE ', 'léa', '日本', '   ', 'zz-none'), {
            nil: undefined,
          }),
          fc.option(
            fc.constantFrom(...WALLHAVEN_SORT_OPTIONS.map((sort) => sort.value), 'newest'),
            {
              nil: undefined,
            },
          ),
          async (catalog, filters, search, sort) => {
            fake.reset()
            fake.catalog = catalog
            // A fresh launch, so no answer is remembered from another catalog
            const { remote } = await launchRemotes()
            const query: BrowseQuery = { filters, search, sort }
            const want = searchModel(catalog, expectedSearch(query)).map(remoteItem)

            const seen: RemoteItem[] = []
            let cursor: string | undefined
            for (let pages = 0; ; pages++) {
              expect(pages).toBeLessThan(6)
              const page = await remote('remote.browse', {
                remote: 'wallhaven',
                query: { ...query, cursor },
              })
              expect(page.items.length).toBeLessThanOrEqual(WALLHAVEN_PAGE_SIZE)
              expect(page.pageSize).toBe(WALLHAVEN_PAGE_SIZE)
              expect(page.total).toBe(want.length)
              seen.push(...page.items)
              cursor = page.nextCursor
              if (!cursor) break
            }
            expect(seen).toEqual(want)

            for (const call of fake.calls) {
              const sent = new URLSearchParams(call.searchParams)
              const sorting = sent.get('sorting')
              expect(WALLHAVEN_SORT_OPTIONS.map((option) => option.value)).toContain(sorting)
              if (sort && sort !== 'newest') expect(sorting).toBe(sort)
              else expect(sorting).toBe(search?.trim() ? 'relevance' : 'toplist')
              for (const key of ['sorting', 'order', 'page', 'topRange', 'seed']) sent.delete(key)
              expect(Object.fromEntries(sent)).toEqual(Object.fromEntries(expectedSearch(query)))
            }
          },
        ),
        params(25),
      )
    },
    timeout(60_000),
  )

  it(
    'fills each home section with at most its limit and no next page, asking Wallhaven as the section says',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fakeCatalog({ minLength: 1, maxLength: 60 }),
          fc.integer({ min: 1, max: 30 }),
          async (catalog, limit) => {
            fake.reset()
            fake.catalog = catalog
            const { remote } = await launchRemotes()
            for (const section of WALLHAVEN_SECTIONS) {
              const page = await remote('remote.browse', {
                remote: 'wallhaven',
                query: { ...section.query, limit },
              })
              const want = searchModel(catalog, expectedSearch(section.query)).map(remoteItem)
              expect(page.items).toEqual(want.slice(0, Math.min(limit, WALLHAVEN_PAGE_SIZE)))
              expect(page.nextCursor).toBeUndefined()

              const sent = fake.calls.at(-1)?.searchParams
              expect(sent?.get('page')).toBe('1')
              if (section.query.sort) expect(sent?.get('sorting')).toBe(section.query.sort)
              expect(sent?.has('topRange')).toBe(sent?.get('sorting') === 'toplist')
              expect(sent?.has('seed')).toBe(sent?.get('sorting') === 'random')
            }
            expect(fake.calls).toHaveLength(WALLHAVEN_SECTIONS.length)
          },
        ),
        params(10),
      )
    },
    timeout(30_000),
  )

  it(
    'says Wallhaven cannot be used when it drops the line, fails or answers nonsense, and announces it',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom<[FakeTrouble, string][]>(
            [{ kind: 'drop' }, OFFLINE],
            [{ kind: 'status', status: 500 }, serverDown(500)],
            [{ kind: 'status', status: 503 }, serverDown(503)],
            [{ kind: 'bad-json' }, UNREADABLE],
            [{ kind: 'wrong-shape' }, UNREADABLE],
          ),
          sfwListing,
          async ([trouble, message], listing) => {
            fake.reset()
            fake.catalog = [listing]
            fake.troubles.push(trouble)
            const { remote, announced } = await launchRemotes()

            await expect(
              remote('remote.browse', { remote: 'wallhaven', query: {} }),
            ).rejects.toMatchObject({ _tag: 'RemoteUnavailable', message })
            expect(await remote('remote.status', { remote: 'wallhaven' })).toEqual({
              state: 'unavailable',
              message,
              downloads: [],
            })
            expect(announced).toContain('remote.status')

            // While it lasts, nothing more is asked, and a download says why
            const calls = fake.calls.length
            await expect(
              remote('remote.browse', { remote: 'wallhaven', query: { search: 'other' } }),
            ).rejects.toMatchObject({ _tag: 'RemoteUnavailable', message })
            expect(
              await remote('remote.mutate', {
                remote: 'wallhaven',
                action: { kind: 'download', id: listing.id },
              }),
            ).toEqual({ success: false, error: message })
            expect(fake.calls).toHaveLength(calls)
          },
        ),
        params(10),
      )
    },
    timeout(30_000),
  )
})

// ── Time: the rate limit, 429s, the cache and outages ──────────────────────

describe('asking Wallhaven over time', () => {
  it(
    'never goes over 45 calls a minute, one after another or all at once, and waits only when it must',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          sfwListing,
          fc.array(fc.nat(4000), { minLength: 1, maxLength: 110 }),
          fc.integer({ min: 0, max: 100 }),
          async (listing, gaps, burst) => {
            fake.reset()
            fake.catalog = [listing]
            const { remote, clock } = await clockedRemote()
            fake.clock = () => clock.now

            const asked: number[] = []
            for (const [index, gap] of gaps.entries()) {
              await clock.advance(gap)
              asked.push(clock.now)
              await remote.browse({ cursor: encodeWorkshopCursor(index + 1) })
            }
            // Under the limit, each call went out as it was asked for: none waited
            if (gaps.length <= 45) expect(clock.requests).toEqual(asked)
            // Then a burst of searches at once, such as a home view's sections
            const pages = await remote.browseAll(
              Array.from({ length: burst }, (_, index) => ({ search: `burst ${index}` })),
            )
            expect(pages).toHaveLength(burst)

            expect(fake.refused).toBe(0)
            expect(fake.calls).toHaveLength(gaps.length + burst)
            expect(remote.status().state).toBe('ready')
          },
        ),
        params(25),
      )
    },
    timeout(60_000),
  )

  it(
    'backs off on 429 as Retry-After says, else doubling, and gives up for a minute after three retries',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          sfwListing,
          fc.integer({ min: 0, max: 6 }),
          fc.constantFrom(undefined, '0', '5', '120', 'junk', 'Wed, 21 Oct 2026 07:28:00 GMT'),
          async (listing, refusals, retryAfter) => {
            fake.reset()
            fake.catalog = [listing]
            for (let index = 0; index < refusals; index++) {
              fake.troubles.push({ kind: 'status', status: 429, retryAfter })
            }
            const { remote, clock } = await clockedRemote()
            const seconds = Number(retryAfter)
            const backoff = (retry: number) =>
              retryAfter !== undefined && Number.isFinite(seconds) && seconds >= 0
                ? Math.min(seconds * 1000, 60_000)
                : Math.min(2000 * 2 ** retry, 60_000)

            if (refusals <= 3) {
              expect((await remote.browse({})).items).toHaveLength(1)
              expect(fake.calls).toHaveLength(refusals + 1)
              expect(gapsOf(clock.requests)).toEqual(
                Array.from({ length: refusals }, (_, i) => backoff(i)),
              )
              expect(remote.status().state).toBe('ready')
              return
            }

            await expect(remote.browse({})).rejects.toThrow(RATE_LIMITED)
            expect(fake.calls).toHaveLength(4)
            expect(gapsOf(clock.requests)).toEqual([0, 1, 2].map(backoff))
            expect(remote.status()).toEqual({
              state: 'unavailable',
              message: RATE_LIMITED,
              downloads: [],
            })
            await expect(remote.browse({ search: 'x' })).rejects.toThrow(RATE_LIMITED)
            expect(fake.calls).toHaveLength(4)

            await clock.advance(59_999)
            expect(remote.status().state).toBe('unavailable')
            await clock.advance(1)
            expect(remote.status().state).toBe('ready')
            fake.troubles.length = 0
            expect((await remote.browse({})).items).toHaveLength(1)
            expect(remote.status().state).toBe('ready')
          },
        ),
        params(25),
      )
    },
    timeout(30_000),
  )

  type Step =
    | { kind: 'browse'; page: number }
    | { kind: 'burst'; page: number }
    | { kind: 'wait'; ms: number }
  const step = fc.oneof(
    fc.record({ kind: fc.constant('browse' as const), page: fc.integer({ min: 1, max: 3 }) }),
    fc.record({ kind: fc.constant('burst' as const), page: fc.integer({ min: 1, max: 3 }) }),
    fc.record({
      kind: fc.constant('wait' as const),
      ms: fc.oneof(
        fc.nat(WALLHAVEN_CACHE_TTL_MS * 1.5),
        fc.constantFrom(WALLHAVEN_CACHE_TTL_MS - 1, WALLHAVEN_CACHE_TTL_MS),
      ),
    }),
  )

  it(
    'asks again for a page only once its answer is ten minutes old, and shares a request in flight',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          sfwListing,
          fc.array(step, { maxLength: 30 }),
          async (listing, steps: Step[]) => {
            fake.reset()
            fake.catalog = [listing]
            const { remote, clock } = await clockedRemote()
            const fetchedAt = new Map<number, number>()
            let want = 0

            for (const next of steps) {
              if (next.kind === 'wait') {
                await clock.advance(next.ms)
                continue
              }
              const at = fetchedAt.get(next.page)
              if (at === undefined || clock.now - at >= WALLHAVEN_CACHE_TTL_MS) {
                want++
                fetchedAt.set(next.page, clock.now)
              }
              const query = { sort: 'toplist', cursor: encodeWorkshopCursor(next.page) }
              const answers = await remote.browseAll(
                Array.from({ length: next.kind === 'burst' ? 4 : 1 }, () => query),
              )
              for (const answer of answers) expect(answer).toEqual(answers[0])
              expect(fake.calls).toHaveLength(want)
            }
          },
        ),
        params(40),
      )
    },
    timeout(30_000),
  )

  it('keeps one random seed across pages until the cache forgets, and sends none for another sort', async () => {
    fake.catalog = [LISTING]
    const { remote, clock } = await clockedRemote()
    await remote.browse({ sort: 'random' })
    await remote.browse({ sort: 'random', cursor: encodeWorkshopCursor(2) })
    await remote.browse({ sort: 'date_added' })
    await clock.advance(WALLHAVEN_CACHE_TTL_MS)
    await remote.browse({ sort: 'random' })
    const seeds = fake.calls.map((call) => call.searchParams.get('seed'))
    expect(seeds[0]).toMatch(/^[a-zA-Z0-9]{6}$/)
    expect(seeds[1]).toBe(seeds[0])
    expect(seeds[2]).toBeNull()
    expect(seeds[3]).toMatch(/^[a-zA-Z0-9]{6}$/)
  })

  it(
    'stays unusable for 30 s after a failure, doubling with each in a row up to 5 min, and recovers on an answer',
    async () => {
      const failure = fc.constantFrom<[FakeTrouble, string][]>(
        [{ kind: 'hang' }, OFFLINE],
        [{ kind: 'drop' }, OFFLINE],
        [{ kind: 'status', status: 502 }, serverDown(502)],
        [{ kind: 'bad-json' }, UNREADABLE],
        [{ kind: 'wrong-shape' }, UNREADABLE],
      )
      await fc.assert(
        fc.asyncProperty(
          sfwListing,
          fc.array(failure, { minLength: 1, maxLength: 6 }),
          async (listing, failures) => {
            fake.reset()
            fake.catalog = [listing]
            const { remote, clock, events } = await clockedRemote(150)

            const failInRow = async (index: number, [trouble, message]: [FakeTrouble, string]) => {
              fake.troubles.push(trouble)
              const announced = events.announced
              await expect(
                remote.browse({ search: `try ${clock.now}` }, { expire: trouble.kind === 'hang' }),
              ).rejects.toThrow(message)
              expect(remote.status()).toEqual({ state: 'unavailable', message, downloads: [] })
              expect(events.announced).toBeGreaterThan(announced)
              const lasts = Math.min(30_000 * 2 ** index, 300_000)
              await clock.advance(lasts - 1)
              expect(remote.status().state).toBe('unavailable')
              await clock.advance(1)
              expect(remote.status().state).toBe('ready')
            }

            for (const [index, next] of failures.entries()) await failInRow(index, next)
            // An answer ends the run of failures: the next lasts 30 s again
            expect((await remote.browse({})).items).toHaveLength(1)
            await failInRow(0, failures[0])
          },
        ),
        params(12),
      )
    },
    timeout(60_000),
  )

  it('gives up on a call that never answers once its time is up, headers or body', async () => {
    fake.catalog = [LISTING]
    const { remote, clock } = await clockedRemote(200)
    fake.troubles.push({ kind: 'hang' }, { kind: 'stall' })
    for (const search of ['headers', 'body']) {
      const started = Date.now()
      await expect(remote.browse({ search }, { expire: true })).rejects.toThrow(OFFLINE)
      expect(Date.now() - started).toBeLessThan(2000)
      expect(remote.status()).toMatchObject({ state: 'unavailable', message: OFFLINE })
      // The outage ends, and the next call meets the next trouble
      await clock.advance(30_000)
    }
  }, 6000)

  it(
    'shows 24 of a page however many Wallhaven sends',
    async () => {
      await fc.assert(
        fc.asyncProperty(sfwListing, fc.integer({ min: 25, max: 6000 }), async (listing, count) => {
          fake.reset()
          fake.catalog = [listing]
          fake.troubles.push({ kind: 'huge', count })
          const { remote } = await clockedRemote()
          const page = await remote.browse({})
          expect(page.items).toHaveLength(WALLHAVEN_PAGE_SIZE)
          expect(page.nextCursor).toBe(encodeWorkshopCursor(2))
          const limited = await remote.browse({ search: 'x', limit: 50 })
          expect(limited.items.length).toBeLessThanOrEqual(WALLHAVEN_PAGE_SIZE)
        }),
        params(8),
      )
    },
    timeout(60_000),
  )
})

// ── Downloads and the library ──────────────────────────────────────────────

const PURITY_RATINGS = { sfw: 'g', sketchy: 'pg13', nsfw: 'r' } as const

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)

/** The library wallpaper a finished download of `listing` must be, but for when it was added: the original file is its own thumbnail. */
const libraryWallpaper = (listing: FakeListing): Omit<Wallpaper, 'dateAdded'> => {
  const file = path.join(DOWNLOADS(), `wallhaven-${listing.id}.${listing.extension}`)
  return {
    id: listing.id,
    provider: 'wallhaven',
    kind: 'image',
    type: 'image',
    title:
      listing.tags.length > 0 ? listing.tags.slice(0, 3).join(', ') : `Wallhaven ${listing.id}`,
    author: listing.uploader ?? 'Wallhaven',
    ageRating: PURITY_RATINGS[listing.purity],
    thumbnail: file,
    // The library keeps the size; the label is drawn from it
    resolution: { width: listing.width, height: listing.height },
    fileSize: listing.fileSize,
    tags: listing.tags,
    installed: true,
    path: file,
  }
}

const folderNames = () => (fs.existsSync(DOWNLOADS()) ? fs.readdirSync(DOWNLOADS()).toSorted() : [])
const metaNames = () => fs.readdirSync(path.join(DOWNLOADS(), WALLHAVEN_META_FOLDER)).toSorted()

describe('downloads', () => {
  it(
    'downloads the originals beside their details, lists them in the library, and removes the ones taken out',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fakeCatalog({ minLength: 1, maxLength: 5 }),
          fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
          async (catalog, removing) => {
            fs.rmSync(DOWNLOADS(), { recursive: true, force: true })
            fake.reset()
            fake.catalog = catalog
            const s = await launchApp()

            const results = await Promise.all(
              catalog.map((listing) =>
                s.remote('remote.mutate', {
                  remote: 'wallhaven',
                  action: { kind: 'download', id: listing.id },
                }),
              ),
            )
            expect(results).toEqual(catalog.map(() => ({ success: true })))
            expect((await s.remote('remote.status', { remote: 'wallhaven' })).downloads).toEqual([])
            expect(folderNames()).toEqual(
              [
                WALLHAVEN_META_FOLDER,
                ...catalog.map((listing) => `wallhaven-${listing.id}.${listing.extension}`),
              ].toSorted(),
            )
            for (const listing of catalog) {
              const file = path.join(DOWNLOADS(), `wallhaven-${listing.id}.${listing.extension}`)
              expect(fs.readFileSync(file).equals(fake.imageBytes(listing))).toBe(true)
            }
            expect(fake.imageCalls.toSorted()).toEqual(catalog.map(({ id }) => id).toSorted())

            expect(await s.library()).toEqual(catalog.toSorted(byId).map(libraryWallpaper))

            // A second download of one already there asks for nothing
            const again = await s.remote('remote.mutate', {
              remote: 'wallhaven',
              action: { kind: 'download', id: catalog[0].id },
            })
            expect(again).toEqual({ success: true })
            expect(fake.imageCalls).toHaveLength(catalog.length)

            const removed = catalog.filter((_, index) => removing[index])
            for (const listing of removed) {
              expect(
                await s.wallpaper('wallpaper.remove', { id: `wallhaven:${listing.id}` }),
              ).toEqual({ success: true })
            }
            const kept = catalog.filter((_, index) => !removing[index])
            expect(await s.library()).toEqual(kept.toSorted(byId).map(libraryWallpaper))
            expect(metaNames()).toEqual(kept.map(({ id }) => `${id}.json`).toSorted())
            expect(folderNames().filter((name) => name.endsWith('.part'))).toEqual([])
          },
        ),
        params(6),
      )
    },
    timeout(90_000),
  )

  it(
    'shows progress, keeps an unfinished download out of the library, and announces it once it lands',
    async () => {
      fs.rmSync(DOWNLOADS(), { recursive: true, force: true })
      const listing = LISTING
      fake.catalog = [listing]
      const s = await launchApp()
      expect(await s.library()).toEqual([])
      const status = () => s.remote('remote.status', { remote: 'wallhaven' })

      fake.holdImages()
      const download = s.remote('remote.mutate', {
        remote: 'wallhaven',
        action: { kind: 'download', id: listing.id },
      })
      await waitFor(status, (now) => now.downloads[0]?.current === 20_000)
      expect((await status()).downloads).toEqual([
        { id: listing.id, current: 20_000, total: 40_000 },
      ])
      expect(await s.library()).toEqual([])
      expect(s.announced).toContain('remote.status')
      // The part file's own change settles before the download lands
      await new Promise((resolve) => setTimeout(resolve, 800))

      const before = s.announced.filter((key) => key === 'wallpaper.getWallpapers').length
      fake.release()
      expect(await download).toEqual({ success: true })
      await waitFor(
        () =>
          Promise.resolve(s.announced.filter((key) => key === 'wallpaper.getWallpapers').length),
        (count) => count > before,
      )
      // The provider's watcher dropped its scan: no refresh is needed to see the download
      expect(await s.library(false)).toEqual([libraryWallpaper(listing)])
    },
    timeout(20_000),
  )

  it('stops a download taken back before it finishes, leaving nothing behind', async () => {
    fs.rmSync(DOWNLOADS(), { recursive: true, force: true })
    const listing = LISTING
    fake.catalog = [listing]
    const s = await launchApp()
    const status = () => s.remote('remote.status', { remote: 'wallhaven' })

    fake.holdImages()
    const download = s.remote('remote.mutate', {
      remote: 'wallhaven',
      action: { kind: 'download', id: listing.id },
    })
    await waitFor(status, (now) => now.downloads[0]?.current === 20_000)
    expect(
      await s.remote('remote.mutate', {
        remote: 'wallhaven',
        action: { kind: 'remove', id: listing.id },
      }),
    ).toEqual({ success: true })
    expect(await download).toEqual({ success: true })
    expect((await status()).downloads).toEqual([])
    expect(folderNames()).toEqual([WALLHAVEN_META_FOLDER])
    expect(metaNames()).toEqual([])
    expect(await s.library()).toEqual([])
  })

  it(
    'says why a download failed and leaves nothing behind',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fakeCatalog({ minLength: 1, maxLength: 1 }),
          fc.constantFrom('status' as const, 'drop' as const, 'unknown' as const),
          async ([listing], failure) => {
            fs.rmSync(DOWNLOADS(), { recursive: true, force: true })
            fake.reset()
            // A fresh launch, so no details are remembered from another run
            const s = await launchRemotes()
            fake.catalog = failure === 'unknown' ? [] : [listing]
            if (failure !== 'unknown') fake.failingImages.set(listing.id, failure)

            const result = await s.remote('remote.mutate', {
              remote: 'wallhaven',
              action: { kind: 'download', id: listing.id },
            })
            if (failure === 'unknown') {
              expect(result).toEqual({
                success: false,
                error: 'Wallhaven has no wallpaper with this id',
              })
            } else {
              expect(result).toMatchObject({ success: false })
              expect(result.error).toMatch(/^Downloading from Wallhaven failed: /)
            }
            expect(folderNames().filter((name) => name !== WALLHAVEN_META_FOLDER)).toEqual([])
            expect((await s.remote('remote.status', { remote: 'wallhaven' })).downloads).toEqual([])
          },
        ),
        params(10),
      )
    },
    timeout(30_000),
  )

  it('refuses an id that is not a Wallhaven id without asking Wallhaven, and one not downloaded', async () => {
    const s = await launchApp()
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constantFrom('', '../etc', 'a/b', 'abc.def', 'x'.repeat(17), ' abc', '%2e%2e'),
          fc.string().filter((id) => !WALLHAVEN_ID_PATTERN.test(id)),
        ),
        fc.constantFrom('download' as const, 'remove' as const),
        async (id, kind) => {
          expect(
            await s.remote('remote.mutate', { remote: 'wallhaven', action: { kind, id } }),
          ).toEqual({ success: false, error: 'Invalid Wallhaven wallpaper id' })
        },
      ),
      params(30),
    )
    expect(fake.calls).toEqual([])
    expect(
      await s.remote('remote.mutate', {
        remote: 'wallhaven',
        action: { kind: 'remove', id: 'abc123' },
      }),
    ).toEqual({ success: false, error: 'This wallpaper is not downloaded' })
  })

  it(
    'refuses folder actions: the app manages the download folder',
    async () => {
      const s = await launchApp()
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('add-folder' as const, 'remove-folder' as const),
          fc.oneof(fc.constant(DOWNLOADS()), fc.constant(env.home), fc.string({ minLength: 1 })),
          async (kind, folder) => {
            expect(
              await s.provider('provider.mutate', {
                provider: 'wallhaven',
                action: { kind, path: folder },
              }),
            ).toEqual({
              success: false,
              error:
                'Wallhaven downloads into a folder the app manages; none can be added or removed',
            })
          },
        ),
        params(20),
      )
    },
    timeout(30_000),
  )

  it(
    'shows a download with swaybg, by its file',
    async () => {
      fs.rmSync(DOWNLOADS(), { recursive: true, force: true })
      const listing = LISTING
      fake.catalog = [listing]
      const s = await launchApp()
      const screen = env.screen('DP-1')
      expect(
        await s.remote('remote.mutate', {
          remote: 'wallhaven',
          action: { kind: 'download', id: listing.id },
        }),
      ).toEqual({ success: true })
      const [wallpaper] = await s.library()
      expect(wallpaper.thumbnail).toBe(wallpaper.path)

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
        { screen, wallpaper_id: `wallhaven:${listing.id}` },
      ])
      await s.wallpaper('wallpaper.stopWalpaper', { screen })
      await waitFor(env.liveBackends, (live) => live.length === 0)
    },
    timeout(30_000),
  )
})
