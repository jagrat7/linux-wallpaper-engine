import { useMemo, useState } from 'react'
import { Store } from 'lucide-react'
import { useAtomValue } from '@effect/atom-react'
import { ExpandingWallpaperGrid } from '@/components/wallpaper/expanding-wallpaper-grid'
import { WorkshopConnectionPrompt } from '@/components/workshop/workshop-connection-prompt'
import { WorkshopPagination } from '@/components/workshop/workshop-pagination'
import { dataOf, errorOf, isLoading, rpcQuery } from '@/lib/rpc'
import { SHIFTS } from '@/lib/page-motion'
import { toWallpaper } from '@/lib/utils'
import { encodeWorkshopCursor } from '@wallpaperx/workshop-cursor'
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
  onClose: () => void
}

export function WorkshopBrowseView({
  remote,
  searchQuery,
  sortBy,
  filters,
  selectedKey,
  onCardClick,
  actions,
  onClose,
}: WorkshopBrowseViewProps) {
  const [page, setPage] = useState(1)

  const query: BrowseQuery = useMemo(
    () => ({
      search: searchQuery || undefined,
      sort: sortBy,
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      cursor: encodeWorkshopCursor(page),
    }),
    [searchQuery, sortBy, filters, page],
  )

  const result = useAtomValue(rpcQuery('remote.browse', { remote, query }, { retry: false }))
  const data = dataOf(result)
  const error = errorOf(result)

  const wallpapers = useMemo(
    () => data?.items.map((item) => toWallpaper(item, remote)) ?? [],
    [data, remote],
  )

  if (error) return <WorkshopConnectionPrompt remote={remote} message={error.message} />

  return (
    <>
      <ExpandingWallpaperGrid
        wallpapers={wallpapers}
        isLoading={isLoading(result)}
        showCompatibilityDot={false}
        selectedKey={selectedKey}
        onCardClick={onCardClick}
        actions={actions}
        onClose={onClose}
        emptyIcon={Store}
        emptyMessage="No workshop items found"
        emptySubMessage="Try a different search term"
      />

      {data && data.items.length > 0 && (
        <div {...SHIFTS} className="mt-4">
          <WorkshopPagination
            page={page}
            totalResults={data.total ?? data.items.length}
            resultsPerPage={data.pageSize ?? data.items.length}
            hasNextPage={Boolean(data.nextCursor)}
            isFetching={result.waiting}
            onPageChange={(next) => {
              onClose()
              setPage(next)
            }}
          />
        </div>
      )}
    </>
  )
}
