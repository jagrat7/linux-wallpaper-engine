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
  useDebouncedWorkshopSearchQuery,
  useWorkshopRemoteFilters,
  useWorkshopSort,
} from '@/contexts/workshop-search-context'
import { useWallpaperSelection } from '@/hooks/use-wallpaper-selection'
import { useWallpaperBackground } from '@/contexts/wallpaper-background-context'
import { invalidate, rpcCall } from '@/lib/rpc'
import { workshopModeAtom } from '@/contexts/atoms/workshop-atoms'
import type { RemoteId } from '@wallpaperx/contracts/remote'

export const Route = createFileRoute('/workshop')({
  component: WorkshopPage,
})

const ACTIVE_REMOTE: RemoteId = 'steam'

function WorkshopPage() {
  const { selectedWallpaper, setSelectedWallpaper, toggleWallpaper } = useWallpaperSelection()
  const [mode, setMode] = useAtom(workshopModeAtom)
  const { sortBy: workshopSortBy } = useWorkshopSort()
  const { debouncedSearchQuery } = useDebouncedWorkshopSearchQuery()
  const filters = useWorkshopRemoteFilters()
  const { setSelectedUrl } = useWallpaperBackground()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshCount, setRefreshCount] = useState(0)

  const hasSearchQuery = (debouncedSearchQuery?.trim().length ?? 0) > 0
  const showBrowse = mode === 'browse' || hasSearchQuery

  // Sync selected wallpaper thumbnail as blurred page background
  useEffect(() => {
    setSelectedUrl(selectedWallpaper?.thumbnail ?? null)
  }, [selectedWallpaper, setSelectedUrl])

  const viewKey = [debouncedSearchQuery, JSON.stringify(filters), workshopSortBy].join('|')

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
        title="Workshop"
        description="Browse wallpapers from Steam Workshop"
        action={<RefreshButton onClick={handleRefresh} isLoading={isRefreshing} />}
      >
        <WorkshopToolbar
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
              remote={ACTIVE_REMOTE}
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
                remote={ACTIVE_REMOTE}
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
                remote={ACTIVE_REMOTE}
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
