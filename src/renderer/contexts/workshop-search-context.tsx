import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { useAtom, useSetAtom } from 'jotai'
import { useDebounce } from '@uidotdev/usehooks'
import { useAtomSet as useEffectAtomSet, useAtomValue as useEffectAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import {
  browseChoicesAtom,
  workshopFilterAgeRatingAtom,
  workshopFilterResolutionAtom,
  workshopFilterTagsAtom,
  workshopFilterTypeAtom,
  workshopSearchQueryAtom,
  workshopSortByAtom,
} from '@/contexts/atoms/workshop-atoms'
import {
  AGE_RATING_VALUES,
  FILTER_TYPE_OPTIONS,
  type AgeRating,
  type WallpaperFilterType,
} from '@wallpaperx/contracts/wallpaper'
import { WORKSHOP_SORT_OPTIONS, type WorkshopSortBy } from '@wallpaperx/contracts/workshop'
import type { FilterField, RemoteId } from '@wallpaperx/contracts/remote'
import { searchOn } from '@/components/workshop/browse-source.utils'

export type { AgeRating, WallpaperFilterType, WorkshopSortBy }

const updateSettingsAtom = rpcMutation('settings.update')

interface WorkshopSearchQueryContextType {
  searchQuery: string
  setSearchQuery: (query: string) => void
}

interface WorkshopSortContextType {
  sortBy: WorkshopSortBy
  setSortBy: (sort: WorkshopSortBy) => void
}

interface WorkshopFilterContextType {
  filterType: WallpaperFilterType[]
  setFilterType: (types: WallpaperFilterType[]) => void
  toggleFilterType: (type: WallpaperFilterType) => void
  filterAgeRating: AgeRating[]
  setFilterAgeRating: (ratings: AgeRating[]) => void
  toggleFilterAgeRating: (rating: AgeRating) => void
  filterTags: string[]
  setFilterTags: (tags: string[]) => void
  toggleTag: (tag: string) => void
  filterResolution: string[]
  setFilterResolution: (resolutions: string[]) => void
  toggleResolution: (res: string) => void
}

export function WorkshopSearchProvider({ children }: { children: ReactNode }) {
  const settings = useEffectAtomValue(rpcQuery('settings.get'), dataOf)

  const setFilterType = useSetAtom(workshopFilterTypeAtom)
  const setFilterAgeRating = useSetAtom(workshopFilterAgeRatingAtom)
  const setFilterTags = useSetAtom(workshopFilterTagsAtom)
  const setFilterResolution = useSetAtom(workshopFilterResolutionAtom)
  const setWorkshopSortBy = useSetAtom(workshopSortByAtom)

  useEffect(() => {
    if (settings) {
      setFilterType(settings.workshopFilterType ?? [])
      setFilterAgeRating(settings.workshopFilterAgeRating ?? [])
      setFilterTags(settings.workshopFilterTags)
      setFilterResolution(settings.workshopFilterResolution)
      setWorkshopSortBy(settings.workshopSortBy)
    }
  }, [
    settings,
    setFilterAgeRating,
    setFilterResolution,
    setFilterTags,
    setFilterType,
    setWorkshopSortBy,
  ])

  return children
}

/** The Browse search on `remote`. A search typed for another source reads as empty. */
export function useWorkshopSearchQuery(remote: RemoteId) {
  const [search, setSearch] = useAtom(workshopSearchQueryAtom)

  return useMemo<WorkshopSearchQueryContextType>(
    () => ({
      searchQuery: searchOn(search, remote),
      setSearchQuery: (query: string) => setSearch({ remote, query }),
    }),
    [search, setSearch, remote],
  )
}

export function useWorkshopSort() {
  const [sortBy, setSortByValue] = useAtom(workshopSortByAtom)
  const updateSettings = useEffectAtomSet(updateSettingsAtom)

  const setSortBy = useCallback(
    (sort: WorkshopSortBy) => {
      setSortByValue(sort)
      updateSettings({ workshopSortBy: sort })
    },
    [setSortByValue, updateSettings],
  )

  return useMemo<WorkshopSortContextType>(
    () => ({
      sortBy,
      setSortBy,
    }),
    [sortBy, setSortBy],
  )
}

export function useWorkshopFilter() {
  const [filterType, setFilterTypeValue] = useAtom(workshopFilterTypeAtom)
  const [filterAgeRating, setFilterAgeRatingValue] = useAtom(workshopFilterAgeRatingAtom)
  const [filterTags, setFilterTagsValue] = useAtom(workshopFilterTagsAtom)
  const [filterResolution, setFilterResolutionValue] = useAtom(workshopFilterResolutionAtom)
  const updateSettings = useEffectAtomSet(updateSettingsAtom)

  const persistWorkshopFilterSettings = useCallback(
    (input: Parameters<typeof updateSettings>[0]) => {
      updateSettings(input)
    },
    [updateSettings],
  )

  const setFilterType = useCallback(
    (types: WallpaperFilterType[]) => {
      setFilterTypeValue(types)
      persistWorkshopFilterSettings({ workshopFilterType: types })
    },
    [persistWorkshopFilterSettings, setFilterTypeValue],
  )

  const toggleFilterType = useCallback(
    (type: WallpaperFilterType) => {
      setFilterTypeValue((prev) => {
        const next = prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type]
        persistWorkshopFilterSettings({ workshopFilterType: next })
        return next
      })
    },
    [persistWorkshopFilterSettings, setFilterTypeValue],
  )

  const setFilterAgeRating = useCallback(
    (ratings: AgeRating[]) => {
      setFilterAgeRatingValue(ratings)
      persistWorkshopFilterSettings({ workshopFilterAgeRating: ratings })
    },
    [persistWorkshopFilterSettings, setFilterAgeRatingValue],
  )

  const toggleFilterAgeRating = useCallback(
    (rating: AgeRating) => {
      setFilterAgeRatingValue((prev) => {
        const next = prev.includes(rating)
          ? prev.filter((item) => item !== rating)
          : [...prev, rating]
        persistWorkshopFilterSettings({ workshopFilterAgeRating: next })
        return next
      })
    },
    [persistWorkshopFilterSettings, setFilterAgeRatingValue],
  )

  const setFilterTags = useCallback(
    (tags: string[]) => {
      setFilterTagsValue(tags)
      persistWorkshopFilterSettings({ workshopFilterTags: tags })
    },
    [persistWorkshopFilterSettings, setFilterTagsValue],
  )

  const toggleTag = useCallback(
    (tag: string) => {
      setFilterTagsValue((prev) => {
        const next = prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
        persistWorkshopFilterSettings({ workshopFilterTags: next })
        return next
      })
    },
    [persistWorkshopFilterSettings, setFilterTagsValue],
  )

  const setFilterResolution = useCallback(
    (resolutions: string[]) => {
      setFilterResolutionValue(resolutions)
      persistWorkshopFilterSettings({ workshopFilterResolution: resolutions })
    },
    [persistWorkshopFilterSettings, setFilterResolutionValue],
  )

  const toggleResolution = useCallback(
    (resolution: string) => {
      setFilterResolutionValue((prev) => {
        const next = prev.includes(resolution)
          ? prev.filter((item) => item !== resolution)
          : [...prev, resolution]
        persistWorkshopFilterSettings({ workshopFilterResolution: next })
        return next
      })
    },
    [persistWorkshopFilterSettings, setFilterResolutionValue],
  )

  return useMemo<WorkshopFilterContextType>(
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
      filterResolution,
      setFilterResolution,
      toggleResolution,
    }),
    [
      filterAgeRating,
      filterResolution,
      filterTags,
      filterType,
      setFilterAgeRating,
      setFilterResolution,
      setFilterTags,
      setFilterType,
      toggleFilterAgeRating,
      toggleResolution,
      toggleTag,
      toggleFilterType,
    ],
  )
}

export function useDebouncedWorkshopSearchQuery(remote: RemoteId, delay = 300) {
  const { searchQuery, setSearchQuery } = useWorkshopSearchQuery(remote)
  const debouncedSearchQuery = useDebounce(searchQuery, delay)

  return {
    searchQuery,
    setSearchQuery,
    debouncedSearchQuery,
  }
}

export function useWorkshopRemoteFilters(): Record<string, string[]> {
  const { filterType, filterAgeRating, filterTags, filterResolution } = useWorkshopFilter()

  return useMemo(() => {
    const filters: Record<string, string[]> = {}
    if (filterType.length > 0) filters.type = filterType
    if (filterAgeRating.length > 0) filters.ageRating = filterAgeRating
    if (filterTags.length > 0) filters.tags = filterTags
    if (filterResolution.length > 0) filters.resolution = filterResolution
    return filters
  }, [filterType, filterAgeRating, filterTags, filterResolution])
}

const NO_FILTERS: Record<string, string[]> = {}

const isFilterType = (value: string): value is WallpaperFilterType =>
  FILTER_TYPE_OPTIONS.some((option) => option.value === value)
const isAgeRating = (value: string): value is AgeRating =>
  AGE_RATING_VALUES.some((rating) => rating === value)
const isWorkshopSort = (value: string): value is WorkshopSortBy =>
  WORKSHOP_SORT_OPTIONS.some((option) => option.value === value)

/**
 * The sort and filters the Browse page sends to `remote`, from the controls it
 * draws (`remote.controls`). Steam's are saved in settings under their own
 * keys, which are its filter keys; every other remote's last for the session.
 */
export function useBrowseControls(remote: RemoteId) {
  const controls = useEffectAtomValue(rpcQuery('remote.controls', { remote }), dataOf)
  const { sortBy, setSortBy } = useWorkshopSort()
  const steamFilters = useWorkshopRemoteFilters()
  const { setFilterType, setFilterAgeRating, setFilterTags, setFilterResolution } =
    useWorkshopFilter()
  const [choices, setChoices] = useAtom(browseChoicesAtom)

  const isSteam = remote === 'steam'
  const sort = isSteam ? sortBy : (choices[remote]?.sort ?? controls?.sorts[0]?.value)
  const filters = isSteam ? steamFilters : (choices[remote]?.filters ?? NO_FILTERS)

  const setFilters = (next: Record<string, string[]>) => {
    if (isSteam) {
      setFilterType((next.type ?? []).filter(isFilterType))
      setFilterAgeRating((next.ageRating ?? []).filter(isAgeRating))
      setFilterTags(next.tags ?? [])
      setFilterResolution(next.resolution ?? [])
      return
    }
    setChoices((previous) => ({ ...previous, [remote]: { ...previous[remote], filters: next } }))
  }

  const setSort = (value: string) => {
    if (isSteam) {
      if (isWorkshopSort(value)) setSortBy(value)
    } else setChoices((previous) => ({ ...previous, [remote]: { filters, sort: value } }))
  }

  // A single-choice filter swaps its value, or clears it when picked again
  const toggleFilter = (field: FilterField, value: string) => {
    const current = filters[field.key] ?? []
    const picked = current.includes(value)
      ? current.filter((item) => item !== value)
      : field.multi
        ? [...current, value]
        : [value]
    const { [field.key]: _removed, ...rest } = filters
    setFilters(picked.length > 0 ? { ...rest, [field.key]: picked } : rest)
  }

  return { controls, sort, setSort, filters, toggleFilter, clearFilters: () => setFilters({}) }
}
