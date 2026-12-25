import { Compass, LayoutGrid } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { SearchInput } from '@/components/search-input'
import { useWorkshopSearchQuery } from '@/contexts/workshop-search-context'
import { WorkshopFiltersDropdown } from '@/components/workshop/workshop-filters-dropdown'
import { WorkshopSortDropdown } from '@/components/workshop/workshop-sort-dropdown'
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

  return (
    <div className="mx-auto flex max-w-2xl items-center gap-3 pt-1.5">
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
      <SearchInput
        placeholder={
          remote === 'steam'
            ? 'Search workshop...'
            : `Search ${providerDescriptor(remote).label}...`
        }
        className="flex-1"
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
      />
      <div className="flex items-center gap-1.5">
        <div className="ring-foreground/10 hover:ring-foreground/30 rounded-lg ring-1">
          <WorkshopFiltersDropdown remote={remote} />
        </div>
        <div className="ring-foreground/10 hover:ring-foreground/30 rounded-lg ring-1">
          <WorkshopSortDropdown remote={remote} />
        </div>
      </div>
    </div>
  )
}
