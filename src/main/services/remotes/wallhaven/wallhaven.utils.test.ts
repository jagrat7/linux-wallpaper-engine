import { Effect, Exit } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  WALLHAVEN_API_URL,
  WALLHAVEN_PAGE_SIZE,
  WALLHAVEN_RATE_LIMIT,
  WALLHAVEN_SORT_OPTIONS,
} from '@wallpaperx/contracts/wallhaven'
import { params } from '#test/helpers/arbitraries'
import { encodeWorkshopCursor } from '../../../../shared/utils/workshop-cursor'
import {
  backoffDelay,
  categoryBits,
  decodeInfoAnswer,
  decodeSearchAnswer,
  extensionOf,
  rateLimitWait,
  searchUrl,
  toDownloadMeta,
  toRemotePage,
  wallhavenSort,
} from './wallhaven.utils'

// The pure Wallhaven API client: the URLs it asks for, what the answers mean, and
// the arithmetic of the rate limit and the backoff. The remote's behaviour over
// the network is in wallhaven.test.ts, against the fake Wallhaven.

const listing = (id: string) => ({
  id,
  url: `https://wallhaven.cc/w/${id}`,
  purity: 'sfw',
  category: 'anime',
  dimension_x: 2560,
  dimension_y: 1440,
  resolution: '2560x1440',
  file_size: 1000,
  file_type: 'image/png',
  path: `https://w.wallhaven.cc/full/${id.slice(0, 2)}/wallhaven-${id}.png`,
  thumbs: {
    large: `https://th.wallhaven.cc/lg/${id}.jpg`,
    original: `https://th.wallhaven.cc/orig/${id}.jpg`,
    small: `https://th.wallhaven.cc/small/${id}.jpg`,
  },
})

const answer = (count: number, meta: Record<string, unknown> = {}) =>
  Effect.runSync(
    decodeSearchAnswer(
      JSON.stringify({
        data: Array.from({ length: count }, (_, index) => listing(`a${index}`)),
        meta: { current_page: 1, last_page: 3, per_page: '24', total: 60, ...meta },
      }),
    ),
  )

describe('searchUrl', () => {
  it('asks for SFW wallpapers with the filters Wallhaven lists, by example', () => {
    const url = new URL(
      searchUrl({
        search: '  nature ',
        sort: 'relevance',
        filters: {
          category: ['people', 'general', 'scene'],
          resolution: ['2560x1440', '3840x2160'],
          ratio: ['21x9', '16:9', '32x9'],
          color: ['nope', '660000', '990000'],
          ageRating: ['r'],
        },
        cursor: encodeWorkshopCursor(3),
      }),
    )
    expect(`${url.origin}${url.pathname}`).toBe(`${WALLHAVEN_API_URL}/search`)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'nature',
      categories: '101',
      purity: '100',
      sorting: 'relevance',
      order: 'desc',
      atleast: '2560x1440',
      ratios: '21x9,32x9',
      colors: '660000',
      page: '3',
    })
  })

  it('sends the top list for a month, and a seed only with a random sort', () => {
    const toplist = new URL(searchUrl({ sort: 'toplist' }, 'abc123')).searchParams
    expect(toplist.get('topRange')).toBe('1M')
    expect(toplist.has('seed')).toBe(false)
    const random = new URL(searchUrl({ sort: 'random' }, 'abc123')).searchParams
    expect(random.get('seed')).toBe('abc123')
    expect(random.has('topRange')).toBe(false)
  })

  it('always sends purity 100, a sort Wallhaven knows and a page from 1, whatever the query', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            search: fc.string(),
            sort: fc.string(),
            filters: fc.dictionary(fc.string(), fc.array(fc.string())),
            cursor: fc.string(),
          },
          { requiredKeys: [] },
        ),
        (query) => {
          const sent = new URL(searchUrl(query)).searchParams
          expect(sent.getAll('purity')).toEqual(['100'])
          expect(WALLHAVEN_SORT_OPTIONS.map((sort) => sort.value)).toContain(sent.get('sorting'))
          expect(sent.get('sorting')).toBe(wallhavenSort(query))
          expect(Number(sent.get('page'))).toBeGreaterThanOrEqual(1)
          expect(sent.get('categories')).toMatch(/^[01]{3}$/)
          expect(sent.get('categories')).not.toBe('000')
        },
      ),
      params(200),
    )
  })

  it('reads all categories when none Wallhaven knows is picked', () => {
    expect(categoryBits(undefined)).toBe('111')
    expect(categoryBits(['scene'])).toBe('111')
    expect(categoryBits(['anime'])).toBe('010')
  })
})

describe('toRemotePage', () => {
  it('shows at most 24 of a page, however many Wallhaven sends', () => {
    fc.assert(
      fc.property(
        fc.nat(500),
        fc.option(fc.integer({ min: 1, max: 100 }), { nil: undefined }),
        (count, limit) => {
          const page = toRemotePage(answer(count), { limit })
          expect(page.items).toHaveLength(Math.min(count, WALLHAVEN_PAGE_SIZE, limit ?? Infinity))
          expect(page.pageSize).toBe(24)
          expect(page.nextCursor).toBe(limit === undefined ? encodeWorkshopCursor(2) : undefined)
        },
      ),
      params(100),
    )
  })

  it('stops paging on the last page', () => {
    expect(toRemotePage(answer(5, { current_page: 3 }), {}).nextCursor).toBeUndefined()
  })

  it('shows the large thumbnail, never the original', () => {
    const [item] = toRemotePage(answer(1), {}).items
    expect(item.previewUrl).toBe('https://th.wallhaven.cc/lg/a0.jpg')
    expect(item).toMatchObject({ kind: 'image', type: 'image', tags: ['Anime'], ageRating: 'g' })
  })
})

describe('answers', () => {
  it('refuses an answer that is not JSON, or not the shape the API documents', () => {
    const bodies = [
      '<html>Just a moment...</html>',
      ...[null, '<html>', { data: [{ id: 1 }], meta: null }, { data: 'x' }].map((bad) =>
        JSON.stringify(bad),
      ),
    ]
    for (const body of bodies) {
      expect(Exit.isFailure(Effect.runSyncExit(decodeSearchAnswer(body)))).toBe(true)
      expect(Exit.isFailure(Effect.runSyncExit(decodeInfoAnswer(body)))).toBe(true)
    }
  })

  it('saves the tags, uploader and source beside a download, and no empty source', () => {
    const info = Effect.runSync(
      decodeInfoAnswer(
        JSON.stringify({
          data: {
            ...listing('9oe8yd'),
            source: '',
            uploader: { username: 'jrmnt' },
            tags: [{ name: 'Léa Pinto' }, { name: 'digital art' }],
          },
        }),
      ),
    )
    expect(toDownloadMeta(info)).toEqual({
      id: '9oe8yd',
      url: 'https://wallhaven.cc/w/9oe8yd',
      uploader: 'jrmnt',
      category: 'anime',
      purity: 'sfw',
      width: 2560,
      height: 1440,
      tags: ['Léa Pinto', 'digital art'],
      source: undefined,
    })
    expect(extensionOf(info.path)).toBe('png')
    expect(extensionOf('https://w.wallhaven.cc/full/x/y.JPG?x=1')).toBe('jpg')
    expect(extensionOf('https://w.wallhaven.cc/full/x/y')).toBe('jpg')
  })
})

describe('the rate limit and backoff', () => {
  it('waits only when 45 calls went out in the last minute, until the oldest ages out', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(120_000), { maxLength: 80 }), fc.nat(120_000), (sent, now) => {
        const past = sent.map((at) => Math.min(at, now))
        const wait = rateLimitWait(past, now, WALLHAVEN_RATE_LIMIT)
        const recent = past.filter((at) => now - at < 60_000)
        if (recent.length < 45) expect(wait).toBe(0)
        else {
          expect(wait).toBeGreaterThan(0)
          expect(rateLimitWait(past, now + wait, WALLHAVEN_RATE_LIMIT)).toBeLessThanOrEqual(
            recent.length > 45 ? 60_000 : 0,
          )
        }
      }),
      params(200),
    )
  })

  it('backs off as Retry-After says, else doubling from 2 s, at most a minute', () => {
    expect([1, 2, 3, 4, 7].map((attempt) => backoffDelay(attempt, null))).toEqual([
      2000, 4000, 8000, 16_000, 60_000,
    ])
    expect(backoffDelay(1, '5')).toBe(5000)
    expect(backoffDelay(1, '0')).toBe(0)
    expect(backoffDelay(2, '600')).toBe(60_000)
    expect(backoffDelay(2, 'Wed, 21 Oct 2026 07:28:00 GMT')).toBe(4000)
    expect(backoffDelay(1, '-3')).toBe(2000)
  })
})
