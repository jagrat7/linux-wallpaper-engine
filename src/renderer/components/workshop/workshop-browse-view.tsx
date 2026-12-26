import { useMemo, useState } from 'react'
import { Store } from 'lucide-react'
import { useAtomValue } from '@effect/atom-react'
import { WallpaperGridLayout } from '@/components/wallpaper/wallpaper-grid-layout'
import { WorkshopConnectionPrompt } from '@/components/workshop/workshop-connection-prompt'
import { WorkshopPagination } from '@/components/workshop/workshop-pagination'
import { dataOf, errorOf, isLoading, rpcQuery } from '@/lib/rpc'
import { toWallpaper } from '@/lib/utils'
import { encodeWorkshopCursor } from '../../../shared/utils/workshop-cursor'
import type { BrowseQuery, RemoteId } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'

interface WorkshopBrowseViewProps {
  remote: RemoteId
  searchQuery: string
  sortBy: string | undefined
  filters: Record<string, string[]>
  selectedKey: WallpaperKey | undefined
  onCardClick: (w: Wallpaper) => void
  actions: WallpaperActions
  columns: number
}

export function WorkshopBrowseView({
  remote,
  searchQuery,
  sortBy,
  filters,
  selectedKey,
  onCardClick,
  actions,
  columns,
}: WorkshopBrowseViewProps) {
  const [page, setPage] = useState(1)
  const remoteStatus = useAtomValue(rpcQuery('remote.status', { remote }), dataOf)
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

  const result = useAtomValue(
    rpcQuery('remote.browse', { remote, query }, { enabled: !isUnavailable, retry: false }),
  )
  const data = dataOf(result)
  const error = errorOf(result)

  const wallpapers = useMemo(
    () => data?.items.map((item) => toWallpaper(item, remote)) ?? [],
    [data, remote],
  )

  if (isUnavailable || error) {
    return (
      <WorkshopConnectionPrompt
        remote={remote}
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
        isLoading={isLoading(result)}
        showCompatibilityDot={false}
        selectedKey={selectedKey}
        onCardClick={onCardClick}
        actions={actions}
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
          isFetching={result.waiting}
          onPageChange={setPage}
        />
      )}
    </>
  )
}
