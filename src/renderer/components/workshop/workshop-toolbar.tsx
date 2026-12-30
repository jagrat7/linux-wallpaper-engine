import type { ReactNode } from 'react'
import { FilterBar } from '@/components/filter-bar'
import { SortMenu } from '@/components/sort-menu'
import { useBrowseControls, useWorkshopSearchQuery } from '@/contexts/workshop-search-context'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import { BrowseSources } from './browse-sources'

interface WorkshopToolbarProps {
  remote: RemoteId
  onSort: (sort: string) => void
  /** The page's own buttons, at the bar's end. */
  end: ReactNode
}

export function WorkshopToolbar({ remote, onSort, end }: WorkshopToolbarProps) {
  const { searchQuery, setSearchQuery } = useWorkshopSearchQuery(remote)
  const { controls, sort, filters, toggleFilter, clearFilters } = useBrowseControls(remote)

  return (
    <FilterBar
      scope={remote}
      placeholder={
        remote === 'steam' ? 'Search workshop...' : `Search ${providerDescriptor(remote).label}...`
      }
      searchQuery={searchQuery}
      setSearchQuery={setSearchQuery}
      fields={controls?.filters ?? []}
      selected={filters}
      onToggle={toggleFilter}
      onClear={clearFilters}
      start={<BrowseSources remote={remote} />}
      sort={
        <>
          <SortMenu options={controls?.sorts ?? []} value={sort} onChange={onSort} />
          {end}
        </>
      }
      leadsPage
    />
  )
}
