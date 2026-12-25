import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { RemoteControls, RemoteItem } from '@wallpaperx/contracts/remote'
import {
  AGE_RATING_OPTIONS,
  AGE_RATING_VALUES,
  AGE_RATINGS,
  FILTER_TYPE_OPTIONS,
  WALLPAPER_TYPE_OPTIONS,
  type AgeRating,
  type Wallpaper,
  type WallpaperType,
} from '@wallpaperx/contracts/wallpaper'
import {
  CURATED_DISCOVER_SECTION_CONFIGS,
  FIRST_PAGE,
  PINNED_DISCOVER_SECTION_CONFIGS,
  UGC_QUERY_TYPE_RANKED_BY_PUBLICATION_DATE,
  UGC_QUERY_TYPE_RANKED_BY_TEXT_SEARCH,
  UGC_QUERY_TYPE_RANKED_BY_TREND,
  WORKSHOP_RESOLUTION_OPTIONS,
  WORKSHOP_SORT_OPTIONS,
  WORKSHOP_SORT_TO_QUERY_TYPE,
  WORKSHOP_TAG_OPTIONS,
  WORKSHOP_TREND_DAYS,
  type WorkshopSortBy,
} from '@wallpaperx/contracts/workshop'

const execFileAsync = promisify(execFile)

// Steam's ISteamUGC::CreateQueryAllUGCRequest returns up to 50 items per numbered page
export const STEAM_PAGE_SIZE = 50
// Steam EItemState bit flags from ISteamUGC::GetItemState
export const STEAM_ITEM_STATE_INSTALLED = 4
export const STEAM_ITEM_STATE_DOWNLOADING = 16
export const STEAM_ITEM_STATE_DOWNLOAD_PENDING = 32

export const AUTO_CONNECT_INTERVAL_MS = 3000
export const DOWNLOAD_POLL_INTERVAL_MS = 1000
export const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
export const STEAM_NOT_RUNNING_MESSAGE = 'Start Steam app to browse Workshop items.'
export const STEAM_DISCONNECTED_MESSAGE =
  'Steam disconnected. Start Steam and reopen the app to browse Workshop items.'

let steamPid = 0

/**
 * Whether a Steam process (`steam` or `steamwebhelper`) is running. Runs `pgrep` only when the
 * pid it last found is gone or belongs to another program.
 */
export async function defaultIsSteamRunning(): Promise<boolean> {
  const name = await readFile(`/proc/${steamPid}/comm`, 'utf8').catch(() => '')
  if (/^steam(webhelper)?$/.test(name.trim())) return true
  try {
    const { stdout } = await execFileAsync('pgrep', ['-x', 'steam|steamwebhelper'])
    steamPid = Number.parseInt(stdout, 10)
    return steamPid > 0
  } catch {
    return false
  }
}

export const STEAM_REMOTE_CONTROLS: RemoteControls = {
  sorts: WORKSHOP_SORT_OPTIONS.map((option) => ({ label: option.label, value: option.value })),
  filters: [
    {
      key: 'tags',
      label: 'Tags',
      multi: true,
      options: WORKSHOP_TAG_OPTIONS.map((option) => ({ label: option.label, value: option.value })),
    },
    {
      key: 'resolution',
      label: 'Resolution',
      multi: true,
      options: WORKSHOP_RESOLUTION_OPTIONS.map((option) => ({
        label: option.label,
        value: option.value,
      })),
    },
    {
      key: 'ageRating',
      label: 'Age rating',
      multi: true,
      options: AGE_RATING_OPTIONS.map((option) => ({ label: option.label, value: option.value })),
    },
    {
      key: 'type',
      label: 'Type',
      multi: true,
      // Steam Workshop has no still images; those come from the other providers
      options: FILTER_TYPE_OPTIONS.filter(
        (option) => option.value !== 'all' && option.value !== 'image',
      ).map((option) => ({
        label: option.label,
        value: option.value,
      })),
    },
  ],
  sections: [
    ...PINNED_DISCOVER_SECTION_CONFIGS.map((section) => ({
      id: section.id,
      title: section.title,
      query: {
        sort: section.queryType === UGC_QUERY_TYPE_RANKED_BY_PUBLICATION_DATE ? 'date' : 'trend',
      },
    })),
    ...CURATED_DISCOVER_SECTION_CONFIGS.map((section) => ({
      id: section.id,
      title: section.title,
      query: section.requiredTags?.length ? { filters: { category: section.requiredTags } } : {},
    })),
  ],
}

export function parseSteamWorkshopId(workshopId: string): bigint | null {
  const normalizedId = workshopId.trim()

  if (!/^\d+$/.test(normalizedId)) {
    return null
  }

  try {
    return BigInt(normalizedId)
  } catch {
    return null
  }
}

export function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number.MAX_SAFE_INTEGER
  }

  return Number(value)
}

export function parseSteamAgeRating(tags: string[]): AgeRating | undefined {
  const normalizedTags = new Set(tags.map((tag) => tag.trim().toLowerCase()))

  return AGE_RATING_VALUES.find((ageRating) =>
    normalizedTags.has(AGE_RATINGS[ageRating].workshopTag.toLowerCase()),
  )
}

export function parseSteamType(tags: string[]): WallpaperType {
  const normalizedTags = new Set(tags.map((tag) => tag.trim().toLowerCase()))

  return (
    WALLPAPER_TYPE_OPTIONS.find((option) => normalizedTags.has(option.label.toLowerCase()))
      ?.value ?? 'scene'
  )
}

export function parseSteamResolution(tags: string[]): Wallpaper['resolution'] {
  const normalizedTags = new Set(tags.map((tag) => tag.trim().toLowerCase()))
  const resolutionTag = WORKSHOP_RESOLUTION_OPTIONS.find((option) =>
    normalizedTags.has(option.label.toLowerCase()),
  )?.label
  const size = resolutionTag?.match(/(\d+) x (\d+)/)

  return {
    width: size ? Number(size[1]) : 0,
    height: size ? Number(size[2]) : 0,
    label: resolutionTag,
  }
}

export function toSteamResolutionTag(value: string): string | null {
  const normalizedValue = value.trim()

  if (!normalizedValue || normalizedValue === 'Unknown') {
    return null
  }

  if (normalizedValue === 'Dynamic resolution' || normalizedValue === 'Other resolution') {
    return normalizedValue
  }

  const resolutionMatch = normalizedValue.match(/^(\d+)x(\d+)$/i)

  if (!resolutionMatch) {
    return normalizedValue
  }

  return `${resolutionMatch[1]} x ${resolutionMatch[2]}`
}

const isAgeRating = (value: string): value is AgeRating =>
  AGE_RATING_VALUES.some((rating) => rating === value)

const isWorkshopSortBy = (value: string): value is WorkshopSortBy =>
  value in WORKSHOP_SORT_TO_QUERY_TYPE

export function resolveSteamQueryType(
  sort?: string,
  search?: string,
): { queryType: number; rankedByTrendDays?: number } {
  const sortedQueryType =
    sort && isWorkshopSortBy(sort)
      ? WORKSHOP_SORT_TO_QUERY_TYPE[sort]
      : UGC_QUERY_TYPE_RANKED_BY_TREND
  const queryType = search ? UGC_QUERY_TYPE_RANKED_BY_TEXT_SEARCH : sortedQueryType

  return {
    queryType,
    rankedByTrendDays:
      queryType === UGC_QUERY_TYPE_RANKED_BY_TREND ? WORKSHOP_TREND_DAYS : undefined,
  }
}

/**
 * Builds the Steam tag sets to query for a `BrowseQuery`'s filters. Each set is one Steam UGC
 * query with `matchAnyTag=false` (AND), and the union across sets gives OR-within-category.
 *
 * `category` tags (used by Discover sections) are required in every set; `type`, `ageRating`,
 * `tags`, and `resolution` are OR axes whose Cartesian product defines the Steam queries.
 */
export function buildSteamFilterCombinations(filters?: Record<string, string[]>): string[][] {
  const alwaysRequired = Array.from(
    new Set((filters?.category ?? []).map((tag) => tag.trim()).filter(Boolean)),
  )
  const customTags = Array.from(
    new Set((filters?.tags ?? []).map((tag) => tag.trim()).filter(Boolean)),
  )
  const resolutionTags = Array.from(
    new Set(
      (filters?.resolution ?? [])
        .map((value) => toSteamResolutionTag(value))
        .filter((value): value is string => value != null),
    ),
  )
  const typeTags = Array.from(
    new Set(
      (filters?.type ?? []).flatMap((type) =>
        WALLPAPER_TYPE_OPTIONS.filter((option) => option.value === type).map(
          (option) => option.label,
        ),
      ),
    ),
  )
  const ageRatingTags = Array.from(
    new Set(
      (filters?.ageRating ?? [])
        .filter(isAgeRating)
        .map((rating) => AGE_RATINGS[rating].workshopTag),
    ),
  )

  const axes: Array<Array<string | null>> = [
    typeTags.length > 0 ? typeTags : [null],
    ageRatingTags.length > 0 ? ageRatingTags : [null],
    customTags.length > 0 ? customTags : [null],
    resolutionTags.length > 0 ? resolutionTags : [null],
  ]

  let combinations: Array<Array<string | null>> = [[]]
  for (const axis of axes) {
    combinations = combinations.flatMap((prefix) => axis.map((value) => [...prefix, value]))
  }

  return combinations.map((combo) => {
    const comboTags = combo.filter((tag): tag is string => typeof tag === 'string')
    return Array.from(new Set([...alwaysRequired, ...comboTags]))
  })
}

type SteamMergeableItem = {
  publishedFileId: bigint
}

export function mergeSteamItemsBySource<T extends SteamMergeableItem>(
  itemGroups: Array<Array<T | null | undefined>>,
  limit?: number,
): T[] {
  const mergedItems: T[] = []
  const seenIds = new Set<string>()
  const normalizedGroups = itemGroups.map((group) =>
    group.filter((item): item is T => item != null),
  )
  const maxGroupLength = normalizedGroups.reduce(
    (currentMax, group) => Math.max(currentMax, group.length),
    0,
  )

  for (let itemIndex = 0; itemIndex < maxGroupLength; itemIndex += 1) {
    for (const group of normalizedGroups) {
      const item = group[itemIndex]

      if (!item) {
        continue
      }

      const itemId = item.publishedFileId.toString()
      if (seenIds.has(itemId)) {
        continue
      }

      seenIds.add(itemId)
      mergedItems.push(item)

      if (limit != null && mergedItems.length >= limit) {
        return mergedItems
      }
    }
  }

  return mergedItems
}

export type SteamPaginatedResultLike<TItem> = {
  items: Array<TItem | null | undefined>
  returnedResults: number
  totalResults: number
  wasCached: boolean
}

function isInvalidSteamPageError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }

  const normalizedMessage = error.message.toLowerCase()
  return normalizedMessage.includes('parameter') && normalizedMessage.includes('invalid')
}

export async function settleSteamPageResults<TItem>(
  requests: Array<Promise<SteamPaginatedResultLike<TItem>>>,
  page: number,
): Promise<SteamPaginatedResultLike<TItem>[]> {
  const settledResults = await Promise.allSettled(requests)
  const results: SteamPaginatedResultLike<TItem>[] = []
  let firstError: unknown = null

  for (const settledResult of settledResults) {
    if (settledResult.status === 'fulfilled') {
      results.push(settledResult.value)
      continue
    }

    // Steam returns an InvalidParameter error when paging past the end of one filter branch
    if (page > FIRST_PAGE && isInvalidSteamPageError(settledResult.reason)) {
      results.push({
        items: [],
        returnedResults: 0,
        totalResults: 0,
        wasCached: false,
      })
      continue
    }

    if (firstError == null) {
      firstError = settledResult.reason
    }
  }

  if (results.length > 0) {
    return results
  }

  throw firstError
}

export type SteamSourceItem = {
  publishedFileId: bigint
  title: string
  owner: {
    steamId64: bigint
  }
  tags: string[]
  previewUrl?: string | null
}

export function mapSteamItems(items: Array<SteamSourceItem | null | undefined>): RemoteItem[] {
  return items
    .filter((item): item is SteamSourceItem => item != null)
    .map((item): RemoteItem => ({
      id: item.publishedFileId.toString(),
      kind: 'wallpaper-engine',
      title: item.title,
      author: item.owner.steamId64.toString(),
      ageRating: parseSteamAgeRating(item.tags),
      type: parseSteamType(item.tags),
      resolution: parseSteamResolution(item.tags),
      tags: item.tags,
      previewUrl: item.previewUrl ?? undefined,
    }))
}
