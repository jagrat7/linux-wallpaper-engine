import { Schema } from 'effect'
import type { Option, RemoteSection } from './remote'

// Wallhaven's API, as https://wallhaven.cc/help/api describes it (checked 2026-11-30)

export const WALLHAVEN_API_URL = 'https://wallhaven.cc/api/v1'

/** A search answers 24 wallpapers a page, whatever is asked. */
export const WALLHAVEN_PAGE_SIZE = 24

/** Wallhaven allows 45 API calls a minute, and answers 429 past that. Image downloads do not count. */
export const WALLHAVEN_RATE_LIMIT = { calls: 45, windowMs: 60_000 } as const

/** How long an API call may take, answer included, before Wallhaven counts as unreachable. */
export const WALLHAVEN_REQUEST_TIMEOUT_MS = 20_000

/** How long a search answer is reused before Wallhaven is asked again. */
export const WALLHAVEN_CACHE_TTL_MS = 10 * 60 * 1000

/** Wallhaven's `purity` bits (sfw, sketchy, nsfw). Without an API key only SFW is allowed. */
export const WALLHAVEN_SFW_PURITY = '100'

export const WALLHAVEN_SORT_OPTIONS = [
  { label: 'Top list', value: 'toplist' },
  { label: 'Latest', value: 'date_added' },
  { label: 'Random', value: 'random' },
  { label: 'Relevance', value: 'relevance' },
  { label: 'Most viewed', value: 'views' },
  { label: 'Most favourited', value: 'favorites' },
] as const satisfies readonly Option[]
export type WallhavenSort = (typeof WALLHAVEN_SORT_OPTIONS)[number]['value']

/** Wallhaven's categories, in the order of its `categories` bits. */
export const WALLHAVEN_CATEGORY_OPTIONS = [
  { label: 'General', value: 'general' },
  { label: 'Anime', value: 'anime' },
  { label: 'People', value: 'people' },
] as const satisfies readonly Option[]

/** Minimum resolutions (`atleast`). */
export const WALLHAVEN_RESOLUTION_OPTIONS = [
  { label: 'At least 1920 x 1080', value: '1920x1080' },
  { label: 'At least 2560 x 1440', value: '2560x1440' },
  { label: 'At least 3440 x 1440', value: '3440x1440' },
  { label: 'At least 3840 x 2160', value: '3840x2160' },
] as const satisfies readonly Option[]

/** Aspect ratios (`ratios`). */
export const WALLHAVEN_RATIO_OPTIONS = [
  { label: '16:9', value: '16x9' },
  { label: '16:10', value: '16x10' },
  { label: '21:9', value: '21x9' },
  { label: '32:9', value: '32x9' },
  { label: '48:9', value: '48x9' },
  { label: '4:3', value: '4x3' },
  { label: '5:4', value: '5x4' },
  { label: '3:2', value: '3x2' },
  { label: '1:1', value: '1x1' },
  { label: '9:16', value: '9x16' },
  { label: '10:16', value: '10x16' },
  { label: '9:18', value: '9x18' },
] as const satisfies readonly Option[]

/** The colours Wallhaven can search by (`colors`), one at a time. */
export const WALLHAVEN_COLOR_OPTIONS = [
  { label: 'Dark red', value: '660000' },
  { label: 'Red', value: '990000' },
  { label: 'Bright red', value: 'cc0000' },
  { label: 'Coral', value: 'cc3333' },
  { label: 'Pink', value: 'ea4c88' },
  { label: 'Purple', value: '993399' },
  { label: 'Violet', value: '663399' },
  { label: 'Indigo', value: '333399' },
  { label: 'Blue', value: '0066cc' },
  { label: 'Sky blue', value: '0099cc' },
  { label: 'Teal', value: '66cccc' },
  { label: 'Lime', value: '77cc33' },
  { label: 'Green', value: '669900' },
  { label: 'Dark green', value: '336600' },
  { label: 'Olive', value: '666600' },
  { label: 'Khaki', value: '999900' },
  { label: 'Mustard', value: 'cccc33' },
  { label: 'Yellow', value: 'ffff00' },
  { label: 'Gold', value: 'ffcc33' },
  { label: 'Orange', value: 'ff9900' },
  { label: 'Bright orange', value: 'ff6600' },
  { label: 'Rust', value: 'cc6633' },
  { label: 'Brown', value: '996633' },
  { label: 'Dark brown', value: '663300' },
  { label: 'Black', value: '000000' },
  { label: 'Grey', value: '999999' },
  { label: 'Light grey', value: 'cccccc' },
  { label: 'White', value: 'ffffff' },
  { label: 'Slate', value: '424153' },
] as const satisfies readonly Option[]

/** The keys of the Wallhaven remote's filters in `BrowseQuery.filters`. */
export const WALLHAVEN_FILTER_KEYS = {
  category: 'category',
  resolution: 'resolution',
  ratio: 'ratio',
  color: 'color',
} as const

/**
 * The Browse page's home view for Wallhaven. A section with a `sort` is pinned
 * first; the others follow in a shuffled order and take the sort the user picked.
 */
export const WALLHAVEN_SECTIONS: readonly RemoteSection[] = [
  { id: 'toplist', title: 'Top this month', query: { sort: 'toplist' } },
  { id: 'latest', title: 'Latest', query: { sort: 'date_added' } },
  { id: 'random', title: 'Random', query: { sort: 'random' } },
  { id: 'anime', title: 'Anime', query: { filters: { category: ['anime'] } } },
  { id: 'nature', title: 'Nature', query: { search: 'nature' } },
  { id: 'landscape', title: 'Landscape', query: { search: 'landscape' } },
  { id: 'space', title: 'Space', query: { search: 'space' } },
  { id: 'city', title: 'City', query: { search: 'city' } },
  { id: 'minimalism', title: 'Minimalism', query: { search: 'minimalism' } },
  { id: 'abstract', title: 'Abstract', query: { search: 'abstract' } },
  { id: 'digital-art', title: 'Digital art', query: { search: 'digital art' } },
  { id: 'cyberpunk', title: 'Cyberpunk', query: { search: 'cyberpunk' } },
]

// ── Downloads ─────────────────────────────────────────────────────────────
// The Wallhaven remote downloads into a folder the app manages, and the
// Wallhaven provider reads it. Both name files the same way:
//
//   wallhaven-<id>.<ext>      the wallpaper, as Wallhaven names it
//   .meta/<id>.json           what Wallhaven says about it: a WallhavenDownloadMeta

/** The folder beside the wallpapers that holds what Wallhaven says about each. */
export const WALLHAVEN_META_FOLDER = '.meta'

/** A Wallhaven wallpaper id, such as `9oe8yd`. */
export const WALLHAVEN_ID_PATTERN = /^[a-z0-9]{1,16}$/i

const WALLHAVEN_FILE_PATTERN = /^wallhaven-([a-z0-9]{1,16})\.(jpe?g|png)$/i

/** The id in a downloaded wallpaper's file name, such as `9oe8yd` in `wallhaven-9oe8yd.jpg`; null for any other file. */
export function parseWallhavenFileName(name: string): string | null {
  return WALLHAVEN_FILE_PATTERN.exec(name)?.[1] ?? null
}

/**
 * What Wallhaven says about a downloaded wallpaper, saved beside it at download
 * time so the provider has its tags and uploader, which a search never answers.
 */
export const WallhavenDownloadMeta = Schema.Struct({
  id: Schema.String,
  /** Its page on wallhaven.cc. */
  url: Schema.String,
  uploader: Schema.optional(Schema.String),
  category: Schema.optional(Schema.String),
  purity: Schema.optional(Schema.String),
  width: Schema.Number,
  height: Schema.Number,
  tags: Schema.Array(Schema.String),
  /** Where the artwork came from, when the uploader said. */
  source: Schema.optional(Schema.String),
})
export type WallhavenDownloadMeta = typeof WallhavenDownloadMeta.Type
