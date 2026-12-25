import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fc from 'fast-check'
import { afterAll, afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  AGE_RATING_VALUES,
  AGE_RATINGS,
  WALLPAPER_TYPE_OPTIONS,
} from '@wallpaperx/contracts/wallpaper'
import { WORKSHOP_RESOLUTION_OPTIONS, WORKSHOP_TAG_OPTIONS } from '@wallpaperx/contracts/workshop'
import { PROVIDER_DESCRIPTORS } from '@wallpaperx/contracts/provider'
import { REMOTE_IDS, type BrowseQuery, type RemoteItem } from '@wallpaperx/contracts/remote'
import { onInvalidate } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { waitFor } from '#test/helpers/fake-commands'
import { fakeSteam, resetFakeSteam, type FakeWorkshopItem } from '#test/helpers/steamworks'
import { createTestEnv } from '#test/helpers/test-env'

// The Steam remote through its RPC routes, against the fake `steamworks.js` in
// test/helpers/steamworks.ts: a Workshop held in memory that answers queries by
// their required tags and pages of 50, and records subscribes and downloads.
// Whether Steam runs is what `pgrep` answers on the sealed PATH.

const env = createTestEnv()
afterAll(() => env.dispose())

// The default pid is above Linux's highest, so it is never a process of this machine
const steamRuns = (running: boolean, pid = 9_999_999) => {
  fakeSteam().running = running
  env.stub(
    'pgrep',
    running ? [{ args: '-x steam|steamwebhelper', stdout: `${pid}\n` }] : [{ exitCode: 1 }],
  )
}

/** A fresh app process: the remote, its routes and the invalidation service, none connected yet. */
const launch = async () => {
  vi.resetModules()
  const { makeAppRuntime } = await import('../../../runtime')
  const { inProcessCaller } = await import('../../../rpc/client')
  const { RemoteRpcs } = await import('../../../../shared/rpc/remote')
  const { RemoteHandlers } = await import('../../../rpc/routes/remote')
  const runtime = makeAppRuntime()
  const announced = { status: 0 }
  onInvalidate(runtime, (key) => {
    if (key === 'remote.status') announced.status++
  })
  // Disposing the runtime disposes the remotes, as quitting does
  disposers.push(() => runtime.dispose())
  return { call: inProcessCaller(RemoteRpcs, RemoteHandlers, runtime), announced }
}
const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
  resetFakeSteam()
})

// ── The catalog ────────────────────────────────────────────────────────────

const TYPES = WALLPAPER_TYPE_OPTIONS.map((option) => option.value)
const RESOLUTIONS = WORKSHOP_RESOLUTION_OPTIONS.slice(0, 6)
const GENRES = [...new Set(WORKSHOP_TAG_OPTIONS.map((option) => option.value))].slice(0, 4)

interface Entry {
  type: (typeof TYPES)[number]
  rating: (typeof AGE_RATING_VALUES)[number]
  resolution: (typeof RESOLUTIONS)[number]
  genres: string[]
  title: string
}

const entry = fc.record({
  type: fc.constantFrom(...TYPES),
  rating: fc.constantFrom(...AGE_RATING_VALUES),
  resolution: fc.constantFrom(...RESOLUTIONS),
  genres: fc.subarray(GENRES, { maxLength: 2 }),
  title: fc.constantFrom('Aurora', 'Ocean', 'City lights', 'Forest'),
})

const itemOf = (
  index: number,
  { type, rating, resolution, genres, title }: Entry,
): FakeWorkshopItem => ({
  publishedFileId: 3_000_000_000n + BigInt(index),
  title: `${title} ${index}`,
  owner: { steamId64: 76_561_198_000_000_000n + BigInt(index) },
  tags: [
    WALLPAPER_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? '',
    AGE_RATINGS[rating].workshopTag,
    resolution.label,
    ...genres,
  ],
  previewUrl: `https://steam.invalid/${index}.jpg`,
})

const filters = fc.record(
  {
    type: fc.subarray(TYPES),
    ageRating: fc.subarray([...AGE_RATING_VALUES]),
    resolution: fc.subarray(RESOLUTIONS.map((option) => option.value)),
    tags: fc.subarray(GENRES),
  },
  { requiredKeys: [] },
)

/** Whether `entry` matches every filter axis that selects something: one of the axis's values, OR within an axis. */
const matches = (
  filter: Partial<Record<'type' | 'ageRating' | 'resolution' | 'tags', string[]>>,
  e: Entry,
) =>
  (!filter.type?.length || filter.type.includes(e.type)) &&
  (!filter.ageRating?.length || filter.ageRating.includes(e.rating)) &&
  (!filter.resolution?.length || filter.resolution.includes(e.resolution.value)) &&
  (!filter.tags?.length || filter.tags.some((tag) => e.genres.includes(tag)))

/** The RemoteItem the UI must get for `entry`, read from its tags as Steam's documented ones. */
const remoteItem = (index: number, e: Entry): RemoteItem => {
  const raw = itemOf(index, e)
  const size = /(\d+) x (\d+)/.exec(e.resolution.label)
  return {
    id: raw.publishedFileId.toString(),
    kind: 'wallpaper-engine',
    title: raw.title,
    author: raw.owner.steamId64.toString(),
    ageRating: e.rating,
    type: e.type,
    resolution: {
      width: size ? Number(size[1]) : 0,
      height: size ? Number(size[2]) : 0,
      label: e.resolution.label,
    },
    tags: raw.tags,
    previewUrl: raw.previewUrl,
  }
}

// ── Browsing ───────────────────────────────────────────────────────────────

describe('browsing', () => {
  it(
    'walks every page of a filtered catalog to exactly the matching items, each once per page, then stops',
    async () => {
      steamRuns(true)
      const { call } = await launch()
      await fc.assert(
        fc.asyncProperty(fc.array(entry, { maxLength: 140 }), filters, async (entries, filter) => {
          fakeSteam().items = entries.map((e, index) => itemOf(index, e))
          const want = entries.flatMap((e, index) =>
            matches(filter, e) ? [remoteItem(index, e)] : [],
          )

          const seen = new Map<string, RemoteItem>()
          let cursor: string | undefined
          for (let pages = 0; ; pages++) {
            expect(pages).toBeLessThan(10)
            const page = await call('remote.browse', {
              remote: 'steam',
              query: { filters: filter, cursor },
            })
            const ids = page.items.map((item) => item.id)
            expect(new Set(ids).size).toBe(ids.length)
            for (const item of page.items) seen.set(item.id, item)
            if (pages === 0) expect(page.total).toBeGreaterThanOrEqual(want.length)
            cursor = page.nextCursor
            if (!cursor) break
          }

          expect([...seen.values()].toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
            want.toSorted((a, b) => a.id.localeCompare(b.id)),
          )
        }),
        params(30),
      )
    },
    timeout(20_000),
  )

  it('gives a one-shot preview of at most `limit` items and no cursor, and finds a title by search', async () => {
    steamRuns(true)
    const { call } = await launch()
    await fc.assert(
      fc.asyncProperty(
        fc.array(entry, { minLength: 1, maxLength: 120 }),
        fc.integer({ min: 1, max: 30 }),
        fc.constantFrom('aurora', 'OCEAN', ' city '),
        async (entries, limit, search) => {
          fakeSteam().items = entries.map((e, index) => itemOf(index, e))
          const query: BrowseQuery = { limit }
          const preview = await call('remote.browse', { remote: 'steam', query })
          expect(preview.items).toHaveLength(Math.min(limit, entries.length))
          expect(preview.nextCursor).toBeUndefined()

          const found = await call('remote.browse', {
            remote: 'steam',
            query: { search, limit: 200 },
          })
          const needle = search.trim().toLowerCase()
          expect(found.items.map((item) => item.title).toSorted()).toEqual(
            entries
              .map((e, index) => itemOf(index, e).title)
              .filter((title) => title.toLowerCase().includes(needle))
              .slice(0, 200)
              .toSorted(),
          )
        },
      ),
      params(20),
    )
  })
})

// ── Steam coming and going ─────────────────────────────────────────────────

describe('Steam', () => {
  it(
    'is unavailable until it starts, then connects by itself, notices when it exits, and never initializes again',
    async () => {
      steamRuns(false)
      const { call, announced } = await launch()

      await expect(call('remote.browse', { remote: 'steam', query: {} })).rejects.toMatchObject({
        _tag: 'RemoteUnavailable',
        message: 'Start Steam app to browse Workshop items.',
      })
      expect(await call('remote.status', { remote: 'steam' })).toEqual({
        state: 'unavailable',
        message: 'Start Steam app to browse Workshop items.',
        downloads: [],
      })
      expect(
        await call('remote.mutate', { remote: 'steam', action: { kind: 'download', id: '1' } }),
      ).toEqual({
        success: false,
        error: 'Start Steam app to browse Workshop items.',
      })
      expect(announced.status).toBe(1)

      // The remote looks for the Steam process every few seconds and connects when it appears
      steamRuns(true)
      await waitFor(
        () => call('remote.status', { remote: 'steam' }),
        (status) => status.state === 'ready',
        { timeoutMs: 8000 },
      )
      await waitFor(
        () => Promise.resolve(announced.status),
        (count) => count === 2,
      )
      expect((await call('remote.browse', { remote: 'steam', query: {} })).items).toEqual([])
      const inits = fakeSteam().inits

      // Steam exits: the remote says so without a browse, and never initializes again
      steamRuns(false)
      await waitFor(
        () => call('remote.status', { remote: 'steam' }),
        (status) => status.state === 'unavailable',
        { timeoutMs: 8000 },
      )
      expect(await call('remote.status', { remote: 'steam' })).toEqual({
        state: 'unavailable',
        message: 'Steam disconnected. Start Steam and reopen the app to browse Workshop items.',
        downloads: [],
      })
      steamRuns(true)
      await expect(call('remote.browse', { remote: 'steam', query: {} })).rejects.toMatchObject({
        _tag: 'RemoteUnavailable',
      })
      expect(fakeSteam().inits).toBe(inits)
    },
    timeout(20_000),
  )

  it('is looked up again only when the process found is gone or has become another program', async () => {
    vi.resetModules()
    const { defaultIsSteamRunning } = await import('./steam.utils')
    for (const end of ['exit', 'exec sleep 60']) {
      const steam = spawn('bash', [
        '-c',
        `printf steam > /proc/$$/comm; echo named; read -r; ${end}`,
      ])
      disposers.push(async () => {
        steam.kill()
      })
      await once(steam.stdout, 'data')
      steamRuns(true, steam.pid)
      expect(await defaultIsSteamRunning()).toBe(true)

      steamRuns(false)
      expect(await defaultIsSteamRunning()).toBe(true)
      steam.stdin.write('\n')
      await waitFor(defaultIsSteamRunning, (running) => !running)
    }
  })

  it('answers only for a remote this version has, which every provider that says it has one does (ADR 0004)', async () => {
    const { call } = await launch()
    const listed = await call('remote.list', undefined)
    // Every remote the contracts name is in this version
    expect(listed).toEqual([...REMOTE_IDS])
    for (const descriptor of PROVIDER_DESCRIPTORS) {
      expect({ provider: descriptor.id, hasRemote: descriptor.hasRemote }).toEqual({
        provider: descriptor.id,
        hasRemote: listed.some((id) => id === descriptor.id),
      })
    }
  })
})

// ── Downloads ──────────────────────────────────────────────────────────────

const INSTALLED = 4
const DOWNLOADING = 16

describe('downloads', () => {
  it(
    'subscribes and downloads, reports progress until Steam installs it, and unsubscribes on remove',
    async () => {
      steamRuns(true)
      const { call } = await launch()
      const steam = fakeSteam()
      const status = () => call('remote.status', { remote: 'steam' })

      steam.downloads.set('3000000001', { current: 10n, total: 100n })
      steam.states.set('3000000001', DOWNLOADING)
      expect(
        await call('remote.mutate', {
          remote: 'steam',
          action: { kind: 'download', id: '3000000001' },
        }),
      ).toEqual({ success: true })
      expect(steam.calls).toEqual([
        { call: 'subscribe', id: '3000000001' },
        { call: 'download', id: '3000000001' },
      ])
      expect((await status()).downloads).toEqual([{ id: '3000000001', current: 10, total: 100 }])

      steam.downloads.set('3000000001', { current: 60n, total: 100n })
      await waitFor(status, (now) => now.downloads[0]?.current === 60, { timeoutMs: 4000 })

      steam.downloads.delete('3000000001')
      steam.states.set('3000000001', INSTALLED)
      await waitFor(status, (now) => now.downloads.length === 0, { timeoutMs: 4000 })

      // A second download, taken back before it finishes
      steam.downloads.set('3000000002', { current: 1n, total: 100n })
      await call('remote.mutate', {
        remote: 'steam',
        action: { kind: 'download', id: '3000000002' },
      })
      expect((await status()).downloads).toHaveLength(1)
      expect(
        await call('remote.mutate', {
          remote: 'steam',
          action: { kind: 'remove', id: '3000000002' },
        }),
      ).toEqual({ success: true })
      expect(steam.calls.at(-1)).toEqual({ call: 'unsubscribe', id: '3000000002' })
      expect((await status()).downloads).toEqual([])
    },
    timeout(20_000),
  )

  it('refuses an id that is not a Workshop item id, without asking Steam', async () => {
    steamRuns(true)
    const { call } = await launch()
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constantFrom('', ' ', '12a', '-5', '1.5', '0x10'),
          fc.string().filter((s) => !/^\d+$/.test(s.trim())),
        ),
        fc.constantFrom('download' as const, 'remove' as const),
        async (id, kind) => {
          expect(await call('remote.mutate', { remote: 'steam', action: { kind, id } })).toEqual({
            success: false,
            error: 'Invalid Steam Workshop item id',
          })
        },
      ),
      params(30),
    )
    expect(fakeSteam().calls).toEqual([])
  })
})
