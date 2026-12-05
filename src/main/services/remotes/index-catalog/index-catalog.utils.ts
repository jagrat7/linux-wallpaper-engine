import { join as joinPath } from 'node:path'
import * as fs from 'node:fs/promises'
import {
  GITHUB_RAW_URL,
  INDEX_CATALOG_PAGE_SIZE,
  INDEX_CATALOG_PREVIEW_PROXY_URL,
  INDEX_CATALOG_PREVIEW_WIDTH,
  type IndexCatalogSource,
} from '@wallpaperx/contracts/index-catalog'
import type {
  BrowseQuery,
  FilterField,
  Option,
  RemoteControls,
  RemoteItem,
  RemoteSection,
} from '@wallpaperx/contracts/remote'
import { IMAGE_FILE_EXTENSIONS } from '@wallpaperx/contracts/wallpaper'
import type { IndexEntry, SavedIndex } from './index-catalog.types'

// ── Reading an index ────────────────────────────────────────────────────

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `value` trimmed when it is a string with something in it. */
export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined

/** `value` as a whole number when it is a positive one. */
export const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined

/** The strings in `value` when it is an array. */
export const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : []

export const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

const extensionOf = (path: string): string => path.slice(path.lastIndexOf('.')).toLowerCase()

/**
 * Whether `path` from an index is a plain relative path: no hidden, `.` or
 * `..` segment, no backslash or NUL. A download writes it under the library
 * folder, so anything else could write outside it, or into the hidden
 * `.meta` folder and part files the provider skips.
 */
export function isSafeCatalogPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || /[\\\0]/.test(path)) return false
  return path.split('/').every((segment) => segment !== '' && !segment.startsWith('.'))
}

/**
 * Whether `path` is an image the app can show, by its extension: the same files
 * the local provider lists. dharmx's MP4s wait for a video renderer.
 */
export const isCatalogImagePath = (path: string): boolean =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === extensionOf(path))

/** Whether `path` from an index can be listed and downloaded: safe, and an image. */
export const isListablePath = (path: string): boolean =>
  isSafeCatalogPath(path) && isCatalogImagePath(path)

/** "a_beach_with_a_bridge_01.jpg" → "A beach with a bridge 01" */
export function titleFromFileName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  return capitalize(name.replace(/[_-]+/g, ' ').trim())
}

/** An entry for a file the index does not list, titled by its name. */
export const untitledEntry = (path: string): IndexEntry => ({
  path,
  title: titleFromFileName(path),
  tags: [],
})

/** Whether `raw` is a saved index, as the remote writes it. */
export function isSavedIndex(raw: unknown): raw is SavedIndex {
  return (
    isRecord(raw) &&
    typeof raw.index === 'string' &&
    typeof raw.checkedAt === 'number' &&
    Array.isArray(raw.entries)
  )
}

/** `entries` with each path once, the first time it appears: a page must never list an id twice. */
export function uniqueEntries(entries: readonly IndexEntry[]): IndexEntry[] {
  const seen = new Set<string>()
  return entries.filter((entry) => !seen.has(entry.path) && seen.add(entry.path))
}

/** Whether a file is at `file`. */
export const fileExists = (file: string): Promise<boolean> =>
  fs.stat(file).then(
    (stat) => stat.isFile(),
    () => false,
  )

// ── Requests ────────────────────────────────────────────────────────────

/**
 * A request's watchdog: `signal` aborts once `ms` pass without `touch()`, and
 * whenever `cancel` aborts. `idle` says which of the two it was. `stop()` ends
 * it once the answer is whole.
 */
export function idleWatch(ms: number, cancel?: AbortSignal) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(), ms)
  }
  touch()
  return {
    signal: cancel ? AbortSignal.any([cancel, controller.signal]) : controller.signal,
    touch,
    stop: () => clearTimeout(timer),
    get idle() {
      return controller.signal.aborted
    },
  }
}

/** `body` read whole as UTF-8 text, calling `onChunk` as each part arrives. */
export async function readText(
  body: ReadableStream<Uint8Array> | null,
  onChunk: () => void,
): Promise<string> {
  if (!body) return ''
  const decoder = new TextDecoder()
  let read = ''
  for await (const chunk of body) {
    onChunk()
    read += decoder.decode(chunk, { stream: true })
  }
  return read + decoder.decode()
}

// ── URLs ────────────────────────────────────────────────────────────────

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

/** `path` in `source`'s repository on raw.githubusercontent.com. */
export const rawUrl = (source: IndexCatalogSource, path: string): string =>
  `${GITHUB_RAW_URL}/${source.repository}/${encodeURIComponent(source.branch)}/${encodePath(path)}`

/** Where to download `path` of `source` from: its media server, else GitHub. */
export const fileUrl = (source: IndexCatalogSource, path: string): string =>
  source.mediaUrl
    ? `${source.mediaUrl.replace(/\/+$/, '')}/${encodePath(path)}`
    : rawUrl(source, path)

/**
 * The image the Browse grid shows for `entry`: the catalog's own preview when
 * it ships one, else the full image resized by the preview proxy, so the grid
 * never loads a full image.
 */
export function previewUrl(source: IndexCatalogSource, entry: IndexEntry): string {
  if (entry.preview) return fileUrl(source, entry.preview)
  const image = fileUrl(source, entry.path).replace(/^https?:\/\//, '')
  const params = new URLSearchParams({
    url: image,
    w: String(INDEX_CATALOG_PREVIEW_WIDTH),
    output: 'jpg',
  })
  return `${INDEX_CATALOG_PREVIEW_PROXY_URL}?${params}`
}

/**
 * `entry` as the Browse page shows it. Its id is its path, which is also where
 * the download sits in the catalog's folder, so the remote and the provider
 * agree on it. The author is the catalog's name: indexes don't name artists.
 */
export const toRemoteItem = (
  source: IndexCatalogSource,
  label: string,
  entry: IndexEntry,
): RemoteItem => ({
  id: entry.path,
  kind: 'image',
  type: 'image',
  title: entry.title,
  author: label,
  tags: entry.tags,
  resolution: { width: entry.width ?? 0, height: entry.height ?? 0 },
  previewUrl: previewUrl(source, entry),
})

// ── Browsing ────────────────────────────────────────────────────────────

/** The sorts an index catalog offers. `index` keeps the catalog's own order. */
export const CATALOG_SORTS = [
  { label: 'Default order', value: 'index' },
  { label: 'Title', value: 'title' },
  { label: 'Largest first', value: 'resolution' },
] as const satisfies readonly Option[]

/** Common screen sizes; the filter keeps images at least that large. */
const RESOLUTION_OPTIONS: Option[] = [
  { label: '1920 x 1080 or larger', value: '1920x1080' },
  { label: '2560 x 1440 or larger', value: '2560x1440' },
  { label: '3840 x 2160 or larger', value: '3840x2160' },
]

const parseResolution = (value: string): { width: number; height: number } | null => {
  const match = /^(\d+)\s*x\s*(\d+)$/i.exec(value.trim())
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

const lower = (values: readonly string[]): Set<string> =>
  new Set(values.map((value) => value.toLowerCase()))

/**
 * Whether `entry` matches `query`'s search and filters. Search words must all
 * appear in its title, path, category or tags. Filters: `category`, `tone`,
 * `color` and `resolution` (at least that size). Any other key is ignored, so
 * a filter meant for another remote never empties the page.
 */
export function matchesQuery(entry: IndexEntry, query: BrowseQuery): boolean {
  const words = query.search?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
  if (words.length > 0) {
    const haystack = [entry.title, entry.path, entry.category ?? '', ...entry.tags]
      .join(' ')
      .toLowerCase()
    if (!words.every((word) => haystack.includes(word))) return false
  }

  for (const [key, values] of Object.entries(query.filters ?? {})) {
    if (values.length === 0) continue
    const wanted = lower(values)
    switch (key) {
      case 'category':
        if (!entry.category || !wanted.has(entry.category.toLowerCase())) return false
        break
      case 'tone':
        if (!entry.tone || !wanted.has(entry.tone.toLowerCase())) return false
        break
      case 'color':
        if (!entry.color || !wanted.has(entry.color.toLowerCase())) return false
        break
      case 'resolution': {
        const sizes = values.flatMap((value) => parseResolution(value) ?? [])
        if (sizes.length === 0) break
        const { width = 0, height = 0 } = entry
        if (!sizes.some((size) => width >= size.width && height >= size.height)) return false
        break
      }
    }
  }
  return true
}

const pixels = (entry: IndexEntry): number => (entry.width ?? 0) * (entry.height ?? 0)

/** `entries` in `sort` order. An unknown sort, such as another remote's, keeps the index order. */
export function sortEntries(entries: IndexEntry[], sort: string | undefined): IndexEntry[] {
  switch (sort) {
    case 'title':
      return entries.toSorted((a, b) => a.title.localeCompare(b.title))
    case 'resolution':
      return entries.toSorted((a, b) => pixels(b) - pixels(a))
    default:
      return entries
  }
}

/**
 * The opaque cursor of a page: an offset into the filtered, sorted index. Also
 * reads the page number the Browse page sends (`{ p }`), as Steam's cursor.
 */
export function decodeCursor(
  cursor: string | undefined,
  pageSize = INDEX_CATALOG_PAGE_SIZE,
): number {
  if (!cursor) return 0
  try {
    const decoded: unknown = JSON.parse(atob(cursor))
    if (!isRecord(decoded)) return 0
    const offset = Number(decoded.o)
    if (Number.isInteger(offset) && offset >= 0) return offset
    const page = Number(decoded.p)
    return Number.isInteger(page) && page >= 1 ? (page - 1) * pageSize : 0
  } catch {
    return 0
  }
}

export const encodeCursor = (offset: number): string => btoa(JSON.stringify({ o: offset }))

// ── Controls ────────────────────────────────────────────────────────────

// "gruvbox-aj" → "Gruvbox-aj"; dharmx's own labels are its folder names capitalised too
const option = (value: string, label = capitalize(value)): Option => ({ label, value })

const byLabel = (a: Option, b: Option): number => a.label.localeCompare(b.label)

/**
 * An index catalog's sorts, filters and home sections, from what its index
 * holds. Home starts with every wallpaper in the catalog's order, pinned and
 * there before the index loads, then its busiest categories. Filters with no
 * values, such as tone in dharmx or before the index loads, are left out.
 */
export function catalogControls(
  entries: readonly IndexEntry[],
  categorySections = 12,
): RemoteControls {
  const categories = new Map<string, number>()
  const tones = new Set<string>()
  const colors = new Set<string>()
  for (const entry of entries) {
    if (entry.category) categories.set(entry.category, (categories.get(entry.category) ?? 0) + 1)
    if (entry.tone) tones.add(entry.tone)
    if (entry.color) colors.add(entry.color)
  }

  const filters: FilterField[] = [
    {
      key: 'category',
      label: 'Category',
      multi: true,
      options: [...categories.keys()].map((slug) => option(slug)).toSorted(byLabel),
    },
    {
      key: 'tone',
      label: 'Tone',
      multi: true,
      options: [...tones].map((tone) => option(tone)).toSorted(byLabel),
    },
    {
      key: 'color',
      label: 'Colour',
      multi: true,
      options: [...colors].map((color) => option(color)).toSorted(byLabel),
    },
    { key: 'resolution', label: 'Resolution', multi: true, options: RESOLUTION_OPTIONS },
  ]

  const sections: RemoteSection[] = [
    { id: 'all', title: 'All wallpapers', query: { sort: 'index' } },
    ...[...categories.entries()]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, categorySections)
      .map(([slug]) => ({
        id: `category:${slug}`,
        title: capitalize(slug),
        query: { filters: { category: [slug] } },
      })),
  ]

  return {
    sorts: [...CATALOG_SORTS],
    filters: filters.filter((field) => field.options.length > 0),
    sections,
  }
}

// How long the catalog counts as unreachable after a failure: doubling from the first, up to the last
export const OUTAGE_FIRST_MS = 30_000

export const OUTAGE_MAX_MS = 5 * 60_000

// At most one progress announcement this often while a download runs
export const PROGRESS_INTERVAL_MS = 250

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// Where saved indexes are kept. Electron loads on first use, so modules that read the remotes load without it
export const savedIndexFolder = async (): Promise<string> =>
  joinPath((await import('electron')).app.getPath('userData'), 'catalog-indexes')
