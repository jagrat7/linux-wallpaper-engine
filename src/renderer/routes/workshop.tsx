import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useAtom } from 'jotai'
import { PageHeader } from '@/components/page-header'
import { WorkshopToolbar } from '@/components/workshop/workshop-toolbar'
import { WorkshopBrowseView } from '@/components/workshop/workshop-browse-view'
import { WorkshopDiscoverView } from '@/components/workshop/workshop-discover-view'
import { WorkshopDetailsPanel } from '@/components/workshop/workshop-details-panel'
import { WallpaperGridShell } from '@/components/wallpaper/wallpaper-grid-shell'
import { ScrollToTopButton } from '@/components/scroll-to-top-button'
import { RefreshButton } from '@/components/wallpaper/refresh-button'
import {
  useBrowseControls,
  useDebouncedWorkshopSearchQuery,
} from '@/contexts/workshop-search-context'
import { useWallpaperSelection } from '@/hooks/use-wallpaper-selection'
import { useWallpaperBackground } from '@/contexts/wallpaper-background-context'
import { invalidate, rpcCall } from '@/lib/rpc'
import { workshopModeAtom } from '@/contexts/atoms/workshop-atoms'
import { z } from 'zod'
import { REMOTE_IDS } from '@wallpaperx/contracts/remote'
import { BrowseProviderDropdown } from '@/components/workshop/browse-provider-dropdown'
import { selectionOn } from '@/components/workshop/browse-source.utils'

// The provider whose catalog the page shows; Steam until another is picked
const browseSearchSchema = z.object({
  remote: z.enum(REMOTE_IDS).optional(),
})

export const Route = createFileRoute('/workshop')({
  component: WorkshopPage,
  validateSearch: browseSearchSchema,
})

function WorkshopPage() {
  const remote = Route.useSearch().remote ?? 'steam'
  const selection = useWallpaperSelection()
  const { setSelectedWallpaper, toggleWallpaper } = selection
  // A wallpaper picked on another source does not carry over to this one, nor come back with it
  const selectedWallpaper = selectionOn(selection.selectedWallpaper, remote)
  if (selection.selectedWallpaper && !selectedWallpaper) setSelectedWallpaper(null)
  const [mode, setMode] = useAtom(workshopModeAtom)
  const { sort: workshopSortBy, filters } = useBrowseControls(remote)
  const { debouncedSearchQuery } = useDebouncedWorkshopSearchQuery(remote)
  const { setSelectedUrl } = useWallpaperBackground()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshCount, setRefreshCount] = useState(0)

  const hasSearchQuery = (debouncedSearchQuery?.trim().length ?? 0) > 0
  const showBrowse = mode === 'browse' || hasSearchQuery

  // Sync selected wallpaper thumbnail as blurred page background
  useEffect(() => {
    setSelectedUrl(selectedWallpaper?.thumbnail ?? null)
  }, [selectedWallpaper, setSelectedUrl])

  const viewKey = [remote, debouncedSearchQuery, JSON.stringify(filters), workshopSortBy].join('|')

  const handleRefresh = async () => {
    setIsRefreshing(true)
    try {
      setRefreshCount((count) => count + 1)
      await rpcCall('wallpaper.invalidateCache')
      await Promise.all([
        invalidate('remote.status'),
        invalidate('remote.browse'),
        invalidate('wallpaper.getWallpapers'),
      ])
    } finally {
      setIsRefreshing(false)
    }
  }

  return (
    <div className="flex h-full flex-col p-6">
      <PageHeader
        title="Browse"
        titleAddon={<BrowseProviderDropdown remote={remote} />}
        action={<RefreshButton onClick={handleRefresh} isLoading={isRefreshing} />}
      >
        <WorkshopToolbar
          remote={remote}
          showBrowse={showBrowse}
          onSelectDiscover={() => setMode('discover')}
          onSelectBrowse={() => setMode('browse')}
        />
      </PageHeader>

      <WallpaperGridShell
        detailsKey={selectedWallpaper?.id}
        details={
          selectedWallpaper ? (
            <WorkshopDetailsPanel
              remote={remote}
              wallpaper={selectedWallpaper}
              onClose={() => setSelectedWallpaper(null)}
            />
          ) : null
        }
      >
        {(columns) => (
          <div className="space-y-4">
            {showBrowse ? (
              <WorkshopBrowseView
                key={viewKey}
                remote={remote}
                searchQuery={debouncedSearchQuery}
                sortBy={workshopSortBy}
                filters={filters}
                selectedId={selectedWallpaper?.id}
                onCardClick={toggleWallpaper}
                columns={columns}
              />
            ) : (
              <WorkshopDiscoverView
                key={`${viewKey}|${refreshCount}`}
                remote={remote}
                sortBy={workshopSortBy}
                filters={filters}
                selectedId={selectedWallpaper?.id}
                onCardClick={toggleWallpaper}
                columns={columns}
              />
            )}
          </div>
        )}
      </WallpaperGridShell>
      <ScrollToTopButton />
    </div>
  )
}
