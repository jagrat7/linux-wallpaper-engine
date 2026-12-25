import { Compass, LayoutGrid } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { FilterBar } from '@/components/filter-bar'
import { SortMenu } from '@/components/sort-menu'
import { useBrowseControls, useWorkshopSearchQuery } from '@/contexts/workshop-search-context'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import type { RemoteId } from '@wallpaperx/contracts/remote'

interface WorkshopToolbarProps {
  remote: RemoteId
  showBrowse: boolean
  onSelectDiscover: () => void
  onSelectBrowse: () => void
}

export function WorkshopToolbar({
  remote,
  showBrowse,
  onSelectDiscover,
  onSelectBrowse,
}: WorkshopToolbarProps) {
  const { searchQuery, setSearchQuery } = useWorkshopSearchQuery(remote)
  const { controls, sort, setSort, filters, toggleFilter, clearFilters } = useBrowseControls(remote)

  return (
    <div className="flex items-center gap-3">
      <div className="flex shrink-0 items-center gap-1">
        <IconButton
          icon={Compass}
          size="sm"
          pressed={!showBrowse}
          onClick={() => {
            setSearchQuery('')
            onSelectDiscover()
          }}
          title="Discover"
        />
        <IconButton
          icon={LayoutGrid}
          size="sm"
          pressed={showBrowse}
          onClick={() => {
            setSearchQuery('')
            onSelectBrowse()
          }}
          title="Browse"
        />
      </div>
      <FilterBar
        className="flex-1"
        scope={remote}
        placeholder={
          remote === 'steam'
            ? 'Search workshop...'
            : `Search ${providerDescriptor(remote).label}...`
        }
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        fields={controls?.filters ?? []}
        selected={filters}
        onToggle={toggleFilter}
        onClear={clearFilters}
        sort={<SortMenu options={controls?.sorts ?? []} value={sort} onChange={setSort} />}
      />
    </div>
  )
}
