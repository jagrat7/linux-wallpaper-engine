import * as fs from 'node:fs/promises'
import {
  GIT_INDEX_FORMATS,
  GIT_PAGE_SIZE,
  GIT_PREVIEW_PROXY_URL,
  GIT_PREVIEW_WIDTH,
  GITHUB_DEFAULT_BRANCH,
  GITHUB_RAW_URL,
  type GitIndexFormat,
  type GitRepository,
} from '@wallpaperx/contracts/git'
import type {
  BrowseQuery,
  FilterField,
  Option,
  RemoteControls,
  RemoteItem,
  RemoteSection,
} from '@wallpaperx/contracts/remote'
import { IMAGE_FILE_EXTENSIONS } from '@wallpaperx/contracts/wallpaper'
import type { GitIndex, GitIndexEntry } from './git.types'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : []

const extensionOf = (path: string): string => path.slice(path.lastIndexOf('.')).toLowerCase()

/**
 * Whether `path` from an index is a plain path inside the repository: relative,
 * no `.` or `..` segment, no backslash or NUL. A download writes it under the
 * library folder, so anything else could write outside it.
 */
export function isSafeRepositoryPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || /[\\\0]/.test(path)) return false
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/**
 * Whether `path` is an image the app can show, by its extension: the same files
 * the local provider lists. dharmx/walls' MP4s wait for a video renderer, and
 * its WebP files for a loader swaybg can count on.
 */
export const isGitImagePath = (path: string): boolean =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === extensionOf(path))

// "a_beach_with_a_bridge_01.jpg" → "A beach with a bridge 01"
function titleFromFileName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  const words = name.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Whether a file is at `file`. */
export const fileExists = (file: string): Promise<boolean> =>
  fs.stat(file).then(
    (stat) => stat.isFile(),
    () => false,
  )

/** An entry for a file no index lists, titled by its name. */
export const untitledEntry = (path: string): GitIndexEntry => ({
  path,
  title: titleFromFileName(path),
  tags: [],
})

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)

// "gruvbox-aj" → "Gruvbox-aj"; dharmx/walls' own labels are its folder names capitalised too
const categoryLabel = (slug: string): string => capitalize(slug)

/**
 * dharmx/walls' `docs/manifest.json`: `{ categories, files }`, each file with
 * its category folder, `alt` text, `type` and size. Leaves out videos and
 * anything with an unsafe path or an extension the image renderer cannot show.
 */
export function parseWallsManifest(raw: unknown): GitIndexEntry[] {
  if (!isRecord(raw) || !Array.isArray(raw.files)) return []
  return raw.files.flatMap((file): GitIndexEntry[] => {
    if (!isRecord(file)) return []
    const path = text(file.path)
    if (!path || !isSafeRepositoryPath(path) || !isGitImagePath(path)) return []
    if (file.type !== undefined && file.type !== 'image') return []
    const category = text(file.category)
    const alt = text(file.alt)
    return [
      {
        path,
        title: alt ? capitalize(alt) : titleFromFileName(path),
        category,
        tags: category ? [category] : [],
        width: count(file.width),
        height: count(file.height),
        bytes: count(file.bytes),
      },
    ]
  })
}

/**
 * bjarneo/wallpapers' `wallpapers.json`: an object keyed by `<tone>/<color>/<file>`.
 * Keeps the title, tone, colour, theme as the category, tags, size and the
 * 1024 px preview, and drops the rest (the generated colour themes are most of
 * the file).
 */
export function parseWallpapersJson(raw: unknown): GitIndexEntry[] {
  if (!isRecord(raw)) return []
  return Object.entries(raw).flatMap(([path, value]): GitIndexEntry[] => {
    if (!isRecord(value) || !isSafeRepositoryPath(path) || !isGitImagePath(path)) return []
    const preview = text(value.medium_path) ?? text(value.thumb_path)
    return [
      {
        path,
        title: text(value.title) ?? titleFromFileName(path),
        category: text(value.theme),
        tone: text(value.tone),
        color: text(value.color),
        tags: texts(value.tags),
        width: count(value.width),
        height: count(value.height),
        bytes: count(value.size_bytes),
        preview: preview && isSafeRepositoryPath(preview) ? preview : undefined,
      },
    ]
  })
}

/** The images in an index file of `format`. Empty when it is not that shape. */
export const parseGitIndex = (format: GitIndexFormat, raw: unknown): GitIndexEntry[] =>
  format === 'walls-manifest' ? parseWallsManifest(raw) : parseWallpapersJson(raw)

/** Whether `raw` is a saved `GitIndex`, as `saveIndex` wrote it. */
export function isSavedGitIndex(raw: unknown): raw is GitIndex {
  return (
    isRecord(raw) &&
    typeof raw.slug === 'string' &&
    typeof raw.index === 'string' &&
    GIT_INDEX_FORMATS.some((format) => format === raw.format) &&
    typeof raw.checkedAt === 'number' &&
    Array.isArray(raw.entries)
  )
}

// ── Ids and URLs ────────────────────────────────────────────────────────

/**
 * A git wallpaper's id: its repository and its path there, such as
 * `dharmx/walls/abstract/foo.png`. It is also where the download sits under
 * the git library folder, so the remote and the provider agree on it.
 */
export const gitItemId = (slug: string, path: string): string => `${slug}/${path}`

/** The repository slug and path in a git wallpaper id, or null when it is not one. */
export function parseGitItemId(id: string): { slug: string; path: string } | null {
  const segments = id.split('/')
  if (segments.length < 3) return null
  const slug = segments.slice(0, 2).join('/')
  const path = segments.slice(2).join('/')
  return isSafeRepositoryPath(slug) && isSafeRepositoryPath(path) ? { slug, path } : null
}

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

/** `path` in `repository` on raw.githubusercontent.com, on its branch or the default one. */
export const gitRawUrl = (repository: GitRepository, path: string): string =>
  `${GITHUB_RAW_URL}/${repository.slug}/${encodeURIComponent(repository.branch ?? GITHUB_DEFAULT_BRANCH)}/${encodePath(path)}`

/** Where to download `path` of `repository` from. */
export const gitFileUrl = (repository: GitRepository, path: string): string =>
  repository.mediaUrl
    ? `${repository.mediaUrl.replace(/\/+$/, '')}/${encodePath(path)}`
    : gitRawUrl(repository, path)

/**
 * The image the Browse grid shows for `entry`: the repository's own preview
 * when it ships one, else the full image resized by the preview proxy, so the
 * grid never loads a full image.
 */
export function gitPreviewUrl(repository: GitRepository, entry: GitIndexEntry): string {
  if (entry.preview) return gitFileUrl(repository, entry.preview)
  const source = gitFileUrl(repository, entry.path).replace(/^https?:\/\//, '')
  const params = new URLSearchParams({ url: source, w: String(GIT_PREVIEW_WIDTH), output: 'jpg' })
  return `${GIT_PREVIEW_PROXY_URL}?${params}`
}

/** `entry` as the Browse page shows it. */
export function toGitRemoteItem(repository: GitRepository, entry: GitIndexEntry): RemoteItem {
  return {
    id: gitItemId(repository.slug, entry.path),
    kind: 'image',
    type: 'image',
    title: entry.title,
    author: repository.slug,
    tags: entry.tags,
    resolution: { width: entry.width ?? 0, height: entry.height ?? 0 },
    previewUrl: gitPreviewUrl(repository, entry),
  }
}

// ── Browsing ────────────────────────────────────────────────────────────

/** The sorts the git remote offers. `index` keeps each repository's own order. */
export const GIT_SORTS = [
  { label: 'Repository order', value: 'index' },
  { label: 'Title', value: 'title' },
  { label: 'Largest first', value: 'resolution' },
] as const satisfies readonly Option[]

/** Common screen sizes; the filter keeps images at least that large. */
const RESOLUTION_OPTIONS: Option[] = [
  { label: '1920 x 1080 or larger', value: '1920x1080' },
  { label: '2560 x 1440 or larger', value: '2560x1440' },
  { label: '3840 x 2160 or larger', value: '3840x2160' },
]

/** One repository's index entry, with the repository it is in. */
export interface GitBrowseEntry {
  repository: GitRepository
  entry: GitIndexEntry
}

const parseResolution = (value: string): { width: number; height: number } | null => {
  const match = /^(\d+)\s*x\s*(\d+)$/i.exec(value.trim())
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

const lower = (values: readonly string[]): Set<string> =>
  new Set(values.map((value) => value.toLowerCase()))

/**
 * Whether `item` matches `query`'s search and filters. Search words must all
 * appear in its title, path, category or tags. Filters: `repository`,
 * `category`, `tone`, `color`, `resolution` (at least that size), and the
 * Browse page's `tags` and `type`. Any other key is ignored, so a filter meant
 * for another remote never empties the page.
 */
export function matchesGitQuery(
  { repository, entry }: GitBrowseEntry,
  query: BrowseQuery,
): boolean {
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
      case 'repository':
        if (!wanted.has(repository.slug.toLowerCase())) return false
        break
      case 'category':
        if (!entry.category || !wanted.has(entry.category.toLowerCase())) return false
        break
      case 'tone':
        if (!entry.tone || !wanted.has(entry.tone.toLowerCase())) return false
        break
      case 'color':
        if (!entry.color || !wanted.has(entry.color.toLowerCase())) return false
        break
      case 'tags': {
        const tags = lower([...entry.tags, entry.category ?? ''])
        if (![...wanted].some((tag) => tags.has(tag))) return false
        break
      }
      case 'type':
        if (!wanted.has('image')) return false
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

const pixels = ({ entry }: GitBrowseEntry): number => (entry.width ?? 0) * (entry.height ?? 0)

/** `entries` in `sort` order. An unknown sort, such as another remote's, keeps the index order. */
export function sortGitEntries(
  entries: GitBrowseEntry[],
  sort: string | undefined,
): GitBrowseEntry[] {
  switch (sort) {
    case 'title':
      return entries.toSorted((a, b) => a.entry.title.localeCompare(b.entry.title))
    case 'resolution':
      return entries.toSorted((a, b) => pixels(b) - pixels(a))
    default:
      return entries
  }
}

/**
 * The opaque cursor of a git page: an offset into the filtered, sorted index.
 * Also reads the page number the Browse page sends (`{ p }`), as Steam's cursor.
 */
export function decodeGitCursor(cursor: string | undefined, pageSize = GIT_PAGE_SIZE): number {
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

export const encodeGitCursor = (offset: number): string => btoa(JSON.stringify({ o: offset }))

// ── Controls ────────────────────────────────────────────────────────────

const option = (value: string, label = categoryLabel(value)): Option => ({ label, value })

const byLabel = (a: Option, b: Option): number => a.label.localeCompare(b.label)

/**
 * The git remote's sorts, filters and home sections, from the repositories in
 * settings and what their indexes hold. Each repository is a home section and
 * a value of the `repository` filter, so Git is one entry on the Browse page.
 * The busiest categories follow as sections.
 */
export function gitControls(
  repositories: readonly GitRepository[],
  indexes: ReadonlyMap<string, readonly GitIndexEntry[]>,
  categorySections = 12,
): RemoteControls {
  const categories = new Map<string, number>()
  const tones = new Set<string>()
  const colors = new Set<string>()
  for (const repository of repositories) {
    for (const entry of indexes.get(repository.slug) ?? []) {
      if (entry.category) categories.set(entry.category, (categories.get(entry.category) ?? 0) + 1)
      if (entry.tone) tones.add(entry.tone)
      if (entry.color) colors.add(entry.color)
    }
  }

  const filters: FilterField[] = [
    {
      key: 'repository',
      label: 'Repository',
      multi: true,
      options: repositories.map((repository) => option(repository.slug, repository.slug)),
    },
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
      options: [...tones].map((t) => option(t)).toSorted(byLabel),
    },
    {
      key: 'color',
      label: 'Colour',
      multi: true,
      options: [...colors].map((c) => option(c)).toSorted(byLabel),
    },
    { key: 'resolution', label: 'Resolution', multi: true, options: RESOLUTION_OPTIONS },
  ]

  const sections: RemoteSection[] = [
    ...repositories.map((repository) => ({
      id: `repository:${repository.slug}`,
      title: repository.slug,
      query: { sort: 'index', filters: { repository: [repository.slug] } },
    })),
    ...[...categories.entries()]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, categorySections)
      .map(([slug]) => ({
        id: `category:${slug}`,
        title: categoryLabel(slug),
        query: { filters: { category: [slug] } },
      })),
  ]

  return {
    sorts: [...GIT_SORTS],
    filters: filters.filter((field) => field.options.length > 0),
    sections,
  }
}
