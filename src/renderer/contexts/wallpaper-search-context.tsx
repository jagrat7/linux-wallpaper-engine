import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { useDebounce } from '@uidotdev/usehooks'
import { useAtom, useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import {
  availableResolutionsAtom,
  availableTagsAtom,
  filterAgeRatingAtom,
  filterColorAtom,
  filterCompatibilityAtom,
  filterResolutionAtom,
  filterTagsAtom,
  filterTypeAtom,
  searchQueryAtom,
  sortByAtom,
  sortOrderAtom,
} from '@/contexts/atoms/search-atoms'
import type { WallpaperColor } from '@wallpaperx/contracts/color'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import type { AgeRating, WallpaperFilterType } from '@wallpaperx/contracts/wallpaper'
import type { SortBy, SortOrder } from '@wallpaperx/contracts/sort'

export type { AgeRating, WallpaperFilterType, SortBy, SortOrder }

const updateSettingsAtom = rpcMutation('settings.update')

interface WallpaperSearchQueryContextType {
  searchQuery: string
  setSearchQuery: (query: string) => void
}

interface WallpaperSortContextType {
  sortBy: SortBy
  setSortBy: (sort: SortBy) => void
  sortOrder: SortOrder
  setSortOrder: (order: SortOrder) => void
}

interface WallpaperFilterContextType {
  filterType: WallpaperFilterType[]
  setFilterType: (types: WallpaperFilterType[]) => void
  toggleFilterType: (type: WallpaperFilterType) => void
  filterAgeRating: AgeRating[]
  setFilterAgeRating: (ratings: AgeRating[]) => void
  toggleFilterAgeRating: (rating: AgeRating) => void
  filterTags: string[]
  setFilterTags: (tags: string[]) => void
  toggleTag: (tag: string) => void
  availableTags: string[]
  setAvailableTags: (tags: string[]) => void
  filterResolution: string[]
  setFilterResolution: (resolutions: string[]) => void
  toggleResolution: (res: string) => void
  availableResolutions: string[]
  setAvailableResolutions: (resolutions: string[]) => void
  filterCompatibility: CompatibilityStatus[]
  setFilterCompatibility: (statuses: CompatibilityStatus[]) => void
  toggleFilterCompatibility: (status: CompatibilityStatus) => void
  filterColor: WallpaperColor[]
  setFilterColor: (colors: WallpaperColor[]) => void
  clearAllFilters: () => void
}

export function WallpaperSearchProvider({ children }: { children: ReactNode }) {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)

  const setFilterType = useAtomSet(filterTypeAtom)
  const setFilterAgeRating = useAtomSet(filterAgeRatingAtom)
  const setFilterTags = useAtomSet(filterTagsAtom)
  const setFilterResolution = useAtomSet(filterResolutionAtom)
  const setFilterColor = useAtomSet(filterColorAtom)
  const setFilterCompatibility = useAtomSet(filterCompatibilityAtom)
  const setSortBy = useAtomSet(sortByAtom)
  const setSortOrder = useAtomSet(sortOrderAtom)

  useEffect(() => {
    if (settings) {
      setFilterType(settings.filterType ?? [])
      setFilterAgeRating(settings.filterAgeRating ?? [])
      setFilterTags(settings.filterTags)
      setFilterResolution(settings.filterResolution)
      setFilterColor(settings.filterColor)
      setFilterCompatibility(settings.filterCompatibility)
      setSortBy(settings.sortBy)
      setSortOrder(settings.sortOrder)
    }
  }, [
    settings,
    setFilterAgeRating,
    setFilterColor,
    setFilterCompatibility,
    setFilterResolution,
    setFilterTags,
    setFilterType,
    setSortBy,
    setSortOrder,
  ])

  return children
}

export function useWallpaperSearchQuery() {
  const [searchQuery, setSearchQuery] = useAtom(searchQueryAtom)

  return useMemo<WallpaperSearchQueryContextType>(
    () => ({
      searchQuery,
      setSearchQuery,
    }),
    [searchQuery, setSearchQuery],
  )
}

export function useWallpaperSort() {
  const [sortBy, setSortByValue] = useAtom(sortByAtom)
  const [sortOrder, setSortOrderValue] = useAtom(sortOrderAtom)
  const updateSettings = useAtomSet(updateSettingsAtom)

  const setSortBy = useCallback(
    (sort: SortBy) => {
      setSortByValue(sort)
      updateSettings({ sortBy: sort })
    },
    [setSortByValue, updateSettings],
  )

  const setSortOrder = useCallback(
    (order: SortOrder) => {
      setSortOrderValue(order)
      updateSettings({ sortOrder: order })
    },
    [setSortOrderValue, updateSettings],
  )

  return useMemo<WallpaperSortContextType>(
    () => ({
      sortBy,
      setSortBy,
      sortOrder,
      setSortOrder,
    }),
    [sortBy, setSortBy, sortOrder, setSortOrder],
  )
}

export function useWallpaperFilter() {
  const [filterType, setFilterTypeValue] = useAtom(filterTypeAtom)
  const [filterAgeRating, setFilterAgeRatingValue] = useAtom(filterAgeRatingAtom)
  const [filterTags, setFilterTagsValue] = useAtom(filterTagsAtom)
  const [availableTags, setAvailableTags] = useAtom(availableTagsAtom)
  const [filterResolution, setFilterResolutionValue] = useAtom(filterResolutionAtom)
  const [availableResolutions, setAvailableResolutions] = useAtom(availableResolutionsAtom)
  const [filterColor, setFilterColorValue] = useAtom(filterColorAtom)
  const [filterCompatibility, setFilterCompatibilityValue] = useAtom(filterCompatibilityAtom)
  const updateSettings = useAtomSet(updateSettingsAtom)

  const setFilterType = useCallback(
    (types: WallpaperFilterType[]) => {
      setFilterTypeValue(types)
      updateSettings({ filterType: types })
    },
    [setFilterTypeValue, updateSettings],
  )

  const toggleFilterType = useCallback(
    (type: WallpaperFilterType) => {
      setFilterTypeValue((prev) => {
        const next = prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type]
        updateSettings({ filterType: next })
        return next
      })
    },
    [setFilterTypeValue, updateSettings],
  )

  const setFilterAgeRating = useCallback(
    (ratings: AgeRating[]) => {
      setFilterAgeRatingValue(ratings)
      updateSettings({ filterAgeRating: ratings })
    },
    [setFilterAgeRatingValue, updateSettings],
  )

  const toggleFilterAgeRating = useCallback(
    (rating: AgeRating) => {
      setFilterAgeRatingValue((prev) => {
        const next = prev.includes(rating)
          ? prev.filter((item) => item !== rating)
          : [...prev, rating]
        updateSettings({ filterAgeRating: next })
        return next
      })
    },
    [setFilterAgeRatingValue, updateSettings],
  )

  const setFilterTags = useCallback(
    (tags: string[]) => {
      setFilterTagsValue(tags)
      updateSettings({ filterTags: tags })
    },
    [setFilterTagsValue, updateSettings],
  )

  const toggleTag = useCallback(
    (tag: string) => {
      setFilterTagsValue((prev) => {
        const next = prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
        updateSettings({ filterTags: next })
        return next
      })
    },
    [setFilterTagsValue, updateSettings],
  )

  const setFilterResolution = useCallback(
    (resolutions: string[]) => {
      setFilterResolutionValue(resolutions)
      updateSettings({ filterResolution: resolutions })
    },
    [setFilterResolutionValue, updateSettings],
  )

  const toggleResolution = useCallback(
    (resolution: string) => {
      setFilterResolutionValue((prev) => {
        const next = prev.includes(resolution)
          ? prev.filter((item) => item !== resolution)
          : [...prev, resolution]
        updateSettings({ filterResolution: next })
        return next
      })
    },
    [setFilterResolutionValue, updateSettings],
  )

  const setFilterColor = useCallback(
    (colors: WallpaperColor[]) => {
      setFilterColorValue(colors)
      updateSettings({ filterColor: colors })
    },
    [setFilterColorValue, updateSettings],
  )

  const setFilterCompatibility = useCallback(
    (statuses: CompatibilityStatus[]) => {
      setFilterCompatibilityValue(statuses)
      updateSettings({ filterCompatibility: statuses })
    },
    [setFilterCompatibilityValue, updateSettings],
  )

  const toggleFilterCompatibility = useCallback(
    (status: CompatibilityStatus) => {
      setFilterCompatibilityValue((prev) => {
        const next = prev.includes(status)
          ? prev.filter((item) => item !== status)
          : [...prev, status]
        updateSettings({ filterCompatibility: next })
        return next
      })
    },
    [setFilterCompatibilityValue, updateSettings],
  )

  const clearAllFilters = useCallback(() => {
    setFilterType([])
    setFilterAgeRating([])
    setFilterResolution([])
    setFilterTags([])
    setFilterCompatibility([])
    setFilterColor([])
  }, [
    setFilterColor,
    setFilterType,
    setFilterAgeRating,
    setFilterResolution,
    setFilterTags,
    setFilterCompatibility,
  ])

  return useMemo<WallpaperFilterContextType>(
    () => ({
      filterType,
      setFilterType,
      toggleFilterType,
      filterAgeRating,
      setFilterAgeRating,
      toggleFilterAgeRating,
      filterTags,
      setFilterTags,
      toggleTag,
      availableTags,
      setAvailableTags,
      filterResolution,
      setFilterResolution,
      toggleResolution,
      availableResolutions,
      setAvailableResolutions,
      filterCompatibility,
      setFilterCompatibility,
      toggleFilterCompatibility,
      filterColor,
      setFilterColor,
      clearAllFilters,
    }),
    [
      filterColor,
      setFilterColor,
      availableResolutions,
      availableTags,
      filterAgeRating,
      filterCompatibility,
      filterResolution,
      filterTags,
      filterType,
      setFilterAgeRating,
      setAvailableResolutions,
      setAvailableTags,
      setFilterCompatibility,
      setFilterResolution,
      setFilterTags,
      setFilterType,
      toggleFilterAgeRating,
      toggleFilterCompatibility,
      toggleResolution,
      toggleTag,
      toggleFilterType,
      clearAllFilters,
    ],
  )
}

export function useWallpaperSearch() {
  return {
    ...useWallpaperSearchQuery(),
    ...useWallpaperSort(),
    ...useWallpaperFilter(),
  }
}

export function useDebouncedWallpaperSearchQuery(delay = 300) {
  const { searchQuery, setSearchQuery } = useWallpaperSearchQuery()
  const debouncedSearchQuery = useDebounce(searchQuery, delay)

  return {
    searchQuery,
    setSearchQuery,
    debouncedSearchQuery,
  }
}
