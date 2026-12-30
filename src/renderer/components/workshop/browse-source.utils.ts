import type {
  FilterField,
  RemoteControls,
  RemoteId,
  RemoteSection,
} from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { isTagField } from '@/components/filter-bar.utils'

/** A search typed on the Browse page, and the source it was typed for. */
export interface BrowseSearch {
  remote: RemoteId
  query: string
}

/** The search to show on `remote`: empty when it was typed for another source. */
export const searchOn = (search: BrowseSearch, remote: RemoteId): string =>
  search.remote === remote ? search.query : ''

/**
 * The selected wallpaper while Browse shows `remote`. One picked on another
 * source is dropped, so its details panel closes and its Download never asks the wrong remote.
 */
export const selectionOn = <W extends Pick<Wallpaper, 'provider'>>(
  selected: W | null,
  remote: RemoteId,
): W | null => (selected?.provider === remote ? selected : null)

/** A section of a source that is about one thing, and what picking it changes in the filter bar. */
export interface Topic extends RemoteSection {
  pick: { search: string } | { field: FilterField; value: string }
}

/** The topics of a source. Its other sections are sorts, such as Trending. */
export const topicsOf = ({ sections, filters }: RemoteControls): Topic[] =>
  sections.flatMap((section): Topic[] => {
    const { sort, search, filters: wanted } = section.query
    if (sort !== undefined) return []
    if (search) return [{ ...section, pick: { search } }]
    const value = wanted?.category?.[0]
    if (value === undefined) return []
    const field = filters.find(
      (one) => isTagField(one) && one.options.some((option) => option.value === value),
    )
    return field ? [{ ...section, pick: { field, value } }] : []
  })

// Set once for a screen or a taste and left on, so these narrow the home view instead of leaving it
const HOME_FILTERS = ['type', 'ageRating', 'resolution', 'ratio']

/** Whether a filter says what to look for, which the home view does not answer. */
export const looksForSomething = (filters: Record<string, string[]>): boolean =>
  Object.entries(filters).some(([key, values]) => values.length > 0 && !HOME_FILTERS.includes(key))
