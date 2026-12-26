import { useMemo, type ReactNode } from 'react'
import { FilterBar } from '@/components/filter-bar'
import type { FilterMarks } from '@/components/filter-list'
import { SortMenu } from '@/components/sort-menu'
import {
  useWallpaperFilter,
  useWallpaperSearchQuery,
  useWallpaperSort,
} from '@/contexts/wallpaper-search-context'
import { isCustomColor, WALLPAPER_COLORS } from '@wallpaperx/contracts/color'
import { COMPATIBILITY_OPTIONS } from '@wallpaperx/contracts/compatibility'
import type { FilterField } from '@wallpaperx/contracts/remote'
import { SORT_OPTIONS } from '@wallpaperx/contracts/sort'
import { AGE_RATING_OPTIONS, WALLPAPER_TYPE_OPTIONS } from '@wallpaperx/contracts/wallpaper'
import { findOptionValue } from '@/lib/utils'

const COMPATIBILITY_MARKS: FilterMarks = {
  dots: Object.fromEntries(COMPATIBILITY_OPTIONS.map(({ value, bgColor }) => [value, bgColor])),
}

const toOption = (value: string) => ({ label: value, value })

interface LibraryFilterBarProps {
  /** How many wallpapers the filters leave; undefined until the library is read. */
  count: number | undefined
  /** How many wallpapers each tag would leave, from `countTags`. */
  tagCounts: Record<string, number>
  /** The page's own buttons, at the bar's start and end. */
  start?: ReactNode
  end?: ReactNode
  leadsPage?: boolean
}

/** The filter bar of the user's own library, on Installed and in the playlist editor. */
export function LibraryFilterBar({
  count,
  tagCounts,
  start,
  end,
  leadsPage,
}: LibraryFilterBarProps) {
  const { searchQuery, setSearchQuery } = useWallpaperSearchQuery()
  const { sortBy, setSortBy, sortOrder, setSortOrder } = useWallpaperSort()
  const filter = useWallpaperFilter()
  const { availableTags, availableResolutions } = filter

  const fields = useMemo(
    () =>
      [
        { key: 'tags', label: 'Tags', multi: true, options: availableTags.map(toOption) },
        { key: 'type', label: 'Type', multi: true, options: [...WALLPAPER_TYPE_OPTIONS] },
        {
          key: 'resolution',
          label: 'Resolution',
          multi: true,
          options: availableResolutions.map(toOption),
        },
        {
          key: 'compatibility',
          label: 'Compatibility',
          multi: true,
          options: COMPATIBILITY_OPTIONS.map(({ label, value }) => ({ label, value })),
        },
        { key: 'ageRating', label: 'Age rating', multi: true, options: AGE_RATING_OPTIONS },
        { key: 'color', label: 'Colour', options: [...WALLPAPER_COLORS] },
      ].filter((field: FilterField) => field.options.length > 0),
    [availableTags, availableResolutions],
  )

  const toggle = (field: FilterField, value: string) => {
    switch (field.key) {
      case 'tags':
        return filter.toggleTag(value)
      case 'resolution':
        return filter.toggleResolution(value)
      case 'type': {
        const type = findOptionValue(WALLPAPER_TYPE_OPTIONS, value)
        return type && filter.toggleFilterType(type)
      }
      case 'compatibility': {
        const status = findOptionValue(COMPATIBILITY_OPTIONS, value)
        return status && filter.toggleFilterCompatibility(status)
      }
      case 'ageRating': {
        const rating = findOptionValue(AGE_RATING_OPTIONS, value)
        return rating && filter.toggleFilterAgeRating(rating)
      }
      case 'color': {
        // One colour at a time: another swaps it, the same one clears it
        const color =
          findOptionValue(WALLPAPER_COLORS, value) ?? (isCustomColor(value) ? value : undefined)
        return color && filter.setFilterColor(filter.filterColor.includes(color) ? [] : [color])
      }
    }
  }

  return (
    <FilterBar
      scope="installed"
      customColors
      placeholder="Search wallpapers..."
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      fields={fields}
      selected={{
        tags: filter.filterTags,
        type: filter.filterType,
        resolution: filter.filterResolution,
        compatibility: filter.filterCompatibility,
        ageRating: filter.filterAgeRating,
        color: filter.filterColor,
      }}
      onToggle={toggle}
      onClear={filter.clearAllFilters}
      marks={{ compatibility: COMPATIBILITY_MARKS, tags: { counts: tagCounts } }}
      count={count}
      sort={
        <>
          <SortMenu
            options={SORT_OPTIONS}
            value={sortBy}
            onChange={setSortBy}
            order={sortOrder}
            onOrderChange={setSortOrder}
          />
          {end}
        </>
      }
      start={start}
      leadsPage={leadsPage}
    />
  )
}
