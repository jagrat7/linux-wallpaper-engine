import { Data, Effect, Schedule, Schema } from 'effect'
import type {
  BrowseQuery,
  RemoteControls,
  RemoteItem,
  RemotePage,
} from '@wallpaperx/contracts/remote'
import type { AgeRating } from '@wallpaperx/contracts/wallpaper'
import {
  WALLHAVEN_API_URL,
  WALLHAVEN_CATEGORY_OPTIONS,
  WALLHAVEN_COLOR_OPTIONS,
  WALLHAVEN_FILTER_KEYS,
  WALLHAVEN_PAGE_SIZE,
  WALLHAVEN_RATIO_OPTIONS,
  WALLHAVEN_RESOLUTION_OPTIONS,
  WALLHAVEN_SECTIONS,
  WALLHAVEN_SFW_PURITY,
  WALLHAVEN_SORT_OPTIONS,
  type WallhavenDownloadMeta,
  type WallhavenSort,
} from '@wallpaperx/contracts/wallhaven'
import type { RemoteUnavailable } from '../../../../shared/rpc/schema'
import {
  decodeWorkshopCursor,
  encodeWorkshopCursor,
} from '../../../../shared/utils/workshop-cursor'
import { DownloadFailed } from '../../../utils/downloads'
import type { WallhavenAnswer } from './wallhaven.types'

// The pure Wallhaven API client: what to ask, and what the answers mean. It
// keeps no state; the remote holds the cache, the rate limit and the downloads.

/** What the Browse page draws for Wallhaven: its sorts, filters and home sections. */
export const WALLHAVEN_REMOTE_CONTROLS: RemoteControls = {
  sorts: WALLHAVEN_SORT_OPTIONS.map(({ label, value }) => ({ label, value })),
  filters: [
    {
      key: WALLHAVEN_FILTER_KEYS.category,
      label: 'Category',
      multi: true,
      options: WALLHAVEN_CATEGORY_OPTIONS.map(({ label, value }) => ({ label, value })),
    },
    {
      key: WALLHAVEN_FILTER_KEYS.resolution,
      label: 'Resolution',
      options: WALLHAVEN_RESOLUTION_OPTIONS.map(({ label, value }) => ({ label, value })),
    },
    {
      key: WALLHAVEN_FILTER_KEYS.ratio,
      label: 'Aspect ratio',
      multi: true,
      options: WALLHAVEN_RATIO_OPTIONS.map(({ label, value }) => ({ label, value })),
    },
    {
      key: WALLHAVEN_FILTER_KEYS.color,
      label: 'Colour',
      options: WALLHAVEN_COLOR_OPTIONS.map(({ label, value }) => ({
        label,
        value,
        swatch: `#${value}`,
      })),
    },
  ],
  sections: [...WALLHAVEN_SECTIONS],
}

// ── Answers ───────────────────────────────────────────────────────────────

// Wallhaven has answered some numbers as strings, such as `per_page: "24"`
const Count = Schema.Union([Schema.Number, Schema.NumberFromString])

/** One wallpaper in a search answer. A search carries no tags and no uploader. */
const Listing = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  purity: Schema.String,
  category: Schema.String,
  dimension_x: Count,
  dimension_y: Count,
  resolution: Schema.String,
  file_size: Count,
  file_type: Schema.String,
  path: Schema.String,
  thumbs: Schema.Struct({
    large: Schema.String,
    original: Schema.String,
    small: Schema.String,
  }),
})
export type WallhavenListing = typeof Listing.Type

const SearchAnswer = Schema.Struct({
  data: Schema.Array(Listing),
  meta: Schema.Struct({
    current_page: Count,
    last_page: Count,
    per_page: Count,
    total: Count,
    seed: Schema.optional(Schema.NullOr(Schema.String)),
  }),
})
export type WallhavenSearchAnswer = typeof SearchAnswer.Type

/** One wallpaper from `/w/<id>`: a listing plus its tags and uploader. */
const InfoAnswer = Schema.Struct({
  data: Schema.Struct({
    ...Listing.fields,
    source: Schema.optional(Schema.String),
    uploader: Schema.optional(Schema.Struct({ username: Schema.String })),
    tags: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
})
export type WallhavenInfo = (typeof InfoAnswer.Type)['data']

/** A search answer's body, read as JSON and checked. Fails when Wallhaven answered something else. */
export const decodeSearchAnswer = Schema.decodeUnknownEffect(Schema.fromJsonString(SearchAnswer))

/** A `/w/<id>` answer's body, read as JSON and checked. Fails when Wallhaven answered something else. */
export const decodeInfoAnswer = (body: string) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(InfoAnswer))(body).pipe(
    Effect.map((answer): WallhavenInfo => answer.data),
  )

// ── Requests ──────────────────────────────────────────────────────────────

const isWallhavenSort = (value: string | undefined): value is WallhavenSort =>
  WALLHAVEN_SORT_OPTIONS.some((option) => option.value === value)

const knownValues = (
  values: readonly string[] | undefined,
  options: readonly { value: string }[],
): string[] => (values ?? []).filter((value) => options.some((option) => option.value === value))

/**
 * The sort a query asks Wallhaven for. A sort Wallhaven does not know, such as
 * one another remote's control left behind, falls back to relevance when
 * searching and to the top list otherwise.
 */
export function wallhavenSort(query: Pick<BrowseQuery, 'sort' | 'search'>): WallhavenSort {
  if (isWallhavenSort(query.sort)) return query.sort
  return query.search?.trim() ? 'relevance' : 'toplist'
}

/** Wallhaven's `categories` bits (general, anime, people) for the picked categories; all when none is. */
export function categoryBits(categories: readonly string[] | undefined): string {
  const picked = knownValues(categories, WALLHAVEN_CATEGORY_OPTIONS)
  if (picked.length === 0) return '111'
  return WALLHAVEN_CATEGORY_OPTIONS.map((option) =>
    picked.includes(option.value) ? '1' : '0',
  ).join('')
}

/** The page a cursor points at. The Browse page numbers its pages with the Workshop cursor. */
export const pageOf = (cursor: string | undefined): number => decodeWorkshopCursor(cursor)

/**
 * The search URL for `query`. Always SFW: other purities need an API key. Filter
 * values Wallhaven does not list are dropped, so a filter another remote's
 * controls left behind never reaches it. `seed` keeps a random sort's pages apart.
 */
export function searchUrl(query: BrowseQuery, seed?: string): string {
  const params = new URLSearchParams()
  const search = query.search?.trim()
  const sort = wallhavenSort(query)
  const filters = query.filters ?? {}
  const resolution = knownValues(
    filters[WALLHAVEN_FILTER_KEYS.resolution],
    WALLHAVEN_RESOLUTION_OPTIONS,
  )
  const ratios = knownValues(filters[WALLHAVEN_FILTER_KEYS.ratio], WALLHAVEN_RATIO_OPTIONS)
  const color = knownValues(filters[WALLHAVEN_FILTER_KEYS.color], WALLHAVEN_COLOR_OPTIONS)

  if (search) params.set('q', search)
  params.set('categories', categoryBits(filters[WALLHAVEN_FILTER_KEYS.category]))
  params.set('purity', WALLHAVEN_SFW_PURITY)
  params.set('sorting', sort)
  params.set('order', 'desc')
  if (sort === 'toplist') params.set('topRange', '1M')
  // Wallhaven takes one minimum resolution and one colour
  if (resolution.length > 0) params.set('atleast', resolution[0])
  if (ratios.length > 0) params.set('ratios', ratios.join(','))
  if (color.length > 0) params.set('colors', color[0])
  params.set('page', String(pageOf(query.cursor)))
  if (sort === 'random' && seed) params.set('seed', seed)

  return `${WALLHAVEN_API_URL}/search?${params}`
}

/** The URL of one wallpaper's details, which carry its tags and uploader. */
export const infoUrl = (id: string): string => `${WALLHAVEN_API_URL}/w/${encodeURIComponent(id)}`

// ── Mapping ───────────────────────────────────────────────────────────────

const PURITY_AGE_RATINGS: Record<string, AgeRating> = { sfw: 'g', sketchy: 'pg13', nsfw: 'r' }

/** The title shown for a Wallhaven wallpaper. Wallhaven has none, so it is named by its first tags, or its id. */
export function wallhavenTitle(id: string, tags: readonly string[] = []): string {
  return tags.length > 0 ? tags.slice(0, 3).join(', ') : `Wallhaven ${id}`
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** One search result as the Browse page shows it. */
export function toRemoteItem(listing: WallhavenListing): RemoteItem {
  return {
    id: listing.id,
    kind: 'image',
    type: 'image',
    title: wallhavenTitle(listing.id),
    author: 'Wallhaven',
    ageRating: PURITY_AGE_RATINGS[listing.purity],
    resolution: {
      width: listing.dimension_x,
      height: listing.dimension_y,
      label: `${listing.dimension_x} x ${listing.dimension_y}`,
    },
    tags: [capitalize(listing.category)],
    previewUrl: listing.thumbs.large,
  }
}

/**
 * One page for the Browse page, at most `WALLHAVEN_PAGE_SIZE` items however many
 * Wallhaven sent. A `limit`ed query is a home section's preview, cut to the limit
 * and with no next page.
 */
export function toRemotePage(answer: WallhavenSearchAnswer, query: BrowseQuery): RemotePage {
  const items = answer.data.slice(0, WALLHAVEN_PAGE_SIZE).map(toRemoteItem)
  const { current_page: page, last_page: lastPage, per_page: perPage, total } = answer.meta
  if (query.limit != null) {
    return { items: items.slice(0, query.limit), total, pageSize: perPage }
  }
  return {
    items,
    nextCursor: page < lastPage ? encodeWorkshopCursor(page + 1) : undefined,
    total,
    pageSize: perPage,
  }
}

/** What is saved beside a download, from its details. */
export function toDownloadMeta(info: WallhavenInfo): WallhavenDownloadMeta {
  return {
    id: info.id,
    url: info.url,
    uploader: info.uploader?.username,
    category: info.category,
    purity: info.purity,
    width: info.dimension_x,
    height: info.dimension_y,
    tags: info.tags.map((tag) => tag.name),
    source: info.source || undefined,
  }
}

/** The file extension of a Wallhaven image URL, such as `jpg`; `jpg` when it has none. */
export function extensionOf(url: string): string {
  return /\.([a-z0-9]+)(?:\?.*)?$/i.exec(url)?.[1]?.toLowerCase() ?? 'jpg'
}

// ── Rate limit ────────────────────────────────────────────────────────────

/**
 * How long to wait before the next call, given when the calls in the window
 * went out: 0 while fewer than `calls` went out in the last `windowMs`.
 */
export function rateLimitWait(
  sent: readonly number[],
  now: number,
  limit: { calls: number; windowMs: number },
): number {
  const recent = sent.filter((at) => now - at < limit.windowMs)
  if (recent.length < limit.calls) return 0
  const oldest = Math.min(...recent)
  return oldest + limit.windowMs - now
}

/**
 * How long to back off after a 429, before retry `attempt` (from 1): what
 * Wallhaven's `Retry-After` says, else doubling from 2 s, at most a minute.
 */
export function backoffDelay(attempt: number, retryAfter: string | null): number {
  const seconds = retryAfter == null ? Number.NaN : Number(retryAfter)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000)
  return Math.min(2000 * 2 ** (attempt - 1), 60_000)
}

/** A random six-character seed, which keeps a random sort's pages from repeating each other. */
export function randomSeed(random: () => number = Math.random): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  return Array.from({ length: 6 }, () => alphabet[Math.floor(random() * alphabet.length)]).join('')
}

// Retries after a 429 before giving up for a while
export const MAX_RATE_LIMIT_RETRIES = 3

// How long Wallhaven counts as unreachable after a failure: doubling from the first, up to the last
export const OUTAGE_FIRST_MS = 30_000

export const OUTAGE_MAX_MS = 5 * 60_000

export const RATE_LIMITED_MS = 60_000

// At most one progress announcement this often while a download runs
export const PROGRESS_INTERVAL_MS = 250

export const OFFLINE_MESSAGE = "Wallhaven can't be reached. Check your internet connection."

export const RATE_LIMITED_MESSAGE = 'Wallhaven is limiting requests. Trying again in a minute.'

export const UNREADABLE_MESSAGE =
  "Wallhaven sent an answer this app can't read. Trying again shortly."

export const serverDownMessage = (status: number) =>
  `Wallhaven is not answering right now (HTTP ${status}). Trying again shortly.`

/**
 * When to ask again after a 429: as `backoffDelay` says for each retry, and
 * `MAX_RATE_LIMIT_RETRIES` times at most before giving up.
 */
export const rateLimitBackoff = Schedule.recurs(MAX_RATE_LIMIT_RETRIES).pipe(
  Schedule.setInputType<WallhavenAnswer>(),
  Schedule.modifyDelay(({ attempt, input }) =>
    Effect.succeed(backoffDelay(attempt, input.retryAfter)),
  ),
)

/** An answer Wallhaven gave that says nothing about whether it can be reached, such as a 404. */
export class WallhavenRequestError extends Data.TaggedError('WallhavenRequestError')<{
  readonly message: string
  readonly status: number
}> {}

/** What a 4xx answer means, other than 429. */
export function requestError(status: number): WallhavenRequestError {
  if (status === 404)
    return new WallhavenRequestError({ message: 'Wallhaven has no wallpaper with this id', status })
  if (status === 401)
    return new WallhavenRequestError({
      message: 'This wallpaper needs a Wallhaven API key',
      status,
    })
  return new WallhavenRequestError({ message: `Wallhaven answered HTTP ${status}`, status })
}

/** Why a download failed, as the Browse page shows it. */
export function downloadError(
  error: RemoteUnavailable | WallhavenRequestError | DownloadFailed,
): string {
  if (error instanceof DownloadFailed) return `Downloading from Wallhaven failed: ${error.message}`
  return error.message
}
