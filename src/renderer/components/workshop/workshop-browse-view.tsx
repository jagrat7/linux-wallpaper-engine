import { useMemo, useState } from 'react'
import { Store } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { WallpaperGridLayout } from '@/components/wallpaper/wallpaper-grid-layout'
import { WorkshopConnectionPrompt } from '@/components/workshop/workshop-connection-prompt'
import { WorkshopPagination } from '@/components/workshop/workshop-pagination'
import { rpcQuery } from '@/lib/rpc'
import { toWallpaper } from '@/lib/utils'
import { encodeWorkshopCursor } from '../../../shared/utils/workshop-cursor'
import type { BrowseQuery, RemoteId } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WorkshopSortBy } from '@wallpaperx/contracts/workshop'

interface WorkshopBrowseViewProps {
  remote: RemoteId
  searchQuery: string
  sortBy: WorkshopSortBy
  filters: Record<string, string[]>
  selectedId: string | undefined
  onCardClick: (w: Wallpaper) => void
  columns: number
}

export function WorkshopBrowseView({
  remote,
  searchQuery,
  sortBy,
  filters,
  selectedId,
  onCardClick,
  columns,
}: WorkshopBrowseViewProps) {
  const [page, setPage] = useState(1)
  const { data: remoteStatus } = useQuery(rpcQuery('remote.status', { remote }))
  const isUnavailable = remoteStatus?.state === 'unavailable'

  const query: BrowseQuery = useMemo(
    () => ({
      search: searchQuery || undefined,
      sort: sortBy,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      cursor: encodeWorkshopCursor(page),
    }),
    [searchQuery, sortBy, filters, page],
  )

  const { data, error, isLoading, isFetching } = useQuery({
    ...rpcQuery('remote.browse', { remote, query }),
    enabled: !isUnavailable,
    retry: false,
  })

  const wallpapers = useMemo(
    () => data?.items.map((item) => toWallpaper(item, remote)) ?? [],
    [data, remote],
  )

  if (isUnavailable || error) {
    return (
      <WorkshopConnectionPrompt
        message={
          remoteStatus?.message ?? error?.message ?? 'Start Steam app to browse Workshop items.'
        }
      />
    )
  }

  return (
    <>
      <WallpaperGridLayout
        wallpapers={wallpapers}
        isLoading={isLoading}
        showCompatibilityDot={false}
        selectedId={selectedId}
        onCardClick={onCardClick}
        columns={columns}
        emptyIcon={Store}
        emptyMessage="No workshop items found"
        emptySubMessage="Try a different search term"
      />

      {data && data.items.length > 0 && (
        <WorkshopPagination
          page={page}
          totalResults={data.total ?? data.items.length}
          resultsPerPage={data.pageSize ?? data.items.length}
          hasNextPage={Boolean(data.nextCursor)}
          isFetching={isFetching}
          onPageChange={setPage}
        />
      )}
    </>
  )
}
