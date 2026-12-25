import { mediaUrl } from '@/lib/platform'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { call, dataOf, errorOf, isLoading, refetch, rpcQuery, runtime } from '@/lib/rpc'
import { useMemo } from 'react'
import type { AgeRating, Wallpaper, WallpaperFilterType } from '@wallpaperx/contracts/wallpaper'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { isOffered, wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import type { SortBy, SortOrder } from '@wallpaperx/contracts/sort'

export interface FilterSortOptions {
  /** The desktop's theme by name: of the themes' wallpapers, only its own are listed. */
  theme: string | null
  searchQuery: string
  filterType: WallpaperFilterType[]
  filterAgeRating: AgeRating[]
  filterTags: string[]
  filterResolution: string[]
  filterCompatibility: CompatibilityStatus[]
  sortBy: SortBy
  sortOrder: SortOrder
  compatibilityMap?: Record<string, CompatibilityStatus>
}

/**
 * Pure utility to filter and sort wallpapers based on search context values.
 * Used by both WallpaperGrid and PlaylistEditorGrid.
 */
export function filterAndSortWallpapers(
  wallpapers: Wallpaper[],
  options: FilterSortOptions,
): Wallpaper[] {
  const {
    searchQuery,
    filterType,
    filterAgeRating,
    filterTags,
    filterResolution,
    filterCompatibility,
    sortBy,
    sortOrder,
    compatibilityMap,
  } = options
  let result = wallpapers.filter((wallpaper) => isOffered(wallpaper, options.theme))

  const normalizedSearchQuery = searchQuery.trim().toLowerCase()
  const hasSearchQuery = normalizedSearchQuery.length > 0
  const hasTypeFilter = filterType.length > 0
  const typeSet = hasTypeFilter ? new Set(filterType) : null
  const hasAgeRatingFilter = filterAgeRating.length > 0
  const ageRatingSet = hasAgeRatingFilter ? new Set(filterAgeRating) : null
  const hasTagFilter = filterTags.length > 0
  const hasResolutionFilter = filterResolution.length > 0
  const hasCompatFilter = filterCompatibility.length > 0 && compatibilityMap
  const compatSet = hasCompatFilter ? new Set(filterCompatibility) : null

  if (
    hasSearchQuery ||
    hasTypeFilter ||
    hasAgeRatingFilter ||
    hasTagFilter ||
    hasCompatFilter ||
    hasResolutionFilter
  ) {
    result = result.filter((w) => {
      if (hasSearchQuery) {
        const matchesSearch =
          w.title.toLowerCase().includes(normalizedSearchQuery) ||
          w.author.toLowerCase().includes(normalizedSearchQuery) ||
          w.tags.some((tag) => tag.toLowerCase().includes(normalizedSearchQuery))

        if (!matchesSearch) return false
      }

      if (typeSet && !typeSet.has(w.type)) return false
      if (ageRatingSet && w.ageRating && !ageRatingSet.has(w.ageRating)) return false
      if (hasTagFilter && !filterTags.some((tag) => w.tags?.includes(tag))) return false
      if (
        hasResolutionFilter &&
        !filterResolution.includes(
          !w.resolution.height || !w.resolution.width
            ? 'Unknown'
            : `${w.resolution.width}x${w.resolution.height}`,
        )
      )
        return false

      if (compatSet && compatibilityMap) {
        const status = compatibilityMap[wallpaperKey(w.provider, w.id)] ?? 'unknown'
        if (!compatSet.has(status)) return false
      }
      return true
    })
  }

  result.sort((a, b) => {
    let comparison = 0
    switch (sortBy) {
      case 'name':
        comparison = a.title.localeCompare(b.title)
        break
      case 'size':
        comparison = a.fileSize - b.fileSize
        break
      case 'recent': {
        // Same asc/desc convention as "date"; never-applied wallpapers fall back to
        // install date so they stay meaningfully ordered
        const aApplied = a.lastAppliedAt ?? 0
        const bApplied = b.lastAppliedAt ?? 0
        comparison = bApplied === aApplied ? a.dateAdded - b.dateAdded : aApplied - bApplied
        break
      }
      case 'date':
        comparison = a.dateAdded - b.dateAdded
        break
    }
    return sortOrder === 'asc' ? comparison : -comparison
  })

  return result
}

// Rescans every provider, then reads the library again
const hardRefreshAtom = runtime.fn((_: void, get) =>
  Effect.andThen(
    call('wallpaper.invalidateCache'),
    refetch(get.registry, ['wallpaper.getWallpapers']),
  ),
)

/**
 * Shared hook that fetches wallpapers, compatibility map, and app settings.
 * Handles the raw-to-Wallpaper transformation with platform-compatible media URLs.
 * Fetches installed wallpapers and related metadata.
 */
export function useWallpapers() {
  const result = useAtomValue(rpcQuery('wallpaper.getWallpapers'))
  const hardRefresh = useAtomSet(hardRefreshAtom, { mode: 'promise' })
  const compatibilityMap = useAtomValue(rpcQuery('wallpaper.getCompatibilityMap'), dataOf)
  const appSettings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const theme = useAtomValue(rpcQuery('settings.systemTheme'), dataOf)?.name ?? null
  const rawWallpapers = dataOf(result)?.wallpapers

  const wallpapers: Wallpaper[] = useMemo(() => {
    if (!rawWallpapers) return []

    return rawWallpapers.map((w) => ({
      id: w.id,
      provider: w.provider,
      kind: w.kind,
      workshopId: w.workshopId,
      title: w.title,
      author: w.author,
      ageRating: w.ageRating,
      type: w.type,
      thumbnail: w.thumbnail ? mediaUrl(w.thumbnail) : '',
      previewUrl: w.previewUrl ? mediaUrl(w.previewUrl) : undefined,
      resolution: w.resolution,
      fileSize: w.fileSize,
      dateAdded: w.dateAdded,
      tags: w.tags,
      installed: w.installed,
      path: w.path,
      lastAppliedAt: w.lastAppliedAt,
    }))
  }, [rawWallpapers])

  return {
    /** Raw data from the backend (before transformation), useful for extracting tags/resolutions */
    rawWallpapers,
    /** Transformed wallpapers with platform-compatible media URLs, every desktop theme's among them */
    wallpapers,
    /** The desktop's theme by name, when it has one */
    theme,
    isLoading: isLoading(result),
    isFetching: result.waiting,
    error: errorOf(result),
    refetch: hardRefresh,
    compatibilityMap,
    appSettings,
  }
}
