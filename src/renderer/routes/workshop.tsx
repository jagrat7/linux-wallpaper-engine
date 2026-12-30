import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAtom, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { WorkshopToolbar } from '@/components/workshop/workshop-toolbar'
import { WorkshopBrowseView } from '@/components/workshop/workshop-browse-view'
import { WorkshopConnectionPrompt } from '@/components/workshop/workshop-connection-prompt'
import { WorkshopHome } from '@/components/workshop/workshop-home'
import { WallpaperActionDialogs } from '@/components/wallpaper/wallpaper-action-dialogs'
import {
  useBrowseControls,
  useDebouncedWorkshopSearchQuery,
} from '@/contexts/workshop-search-context'
import { useWallpaperActions } from '@/hooks/use-wallpaper-actions'
import { useWallpaperSelection } from '@/hooks/use-wallpaper-selection'
import { useWallpaperBackground } from '@/contexts/wallpaper-background-context'
import { SHIFTS } from '@/lib/page-motion'
import { call, dataOf, refetch, rpcQuery, runtime } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { z } from 'zod'
import { REMOTE_IDS, type RemoteId, type RemoteSection } from '@wallpaperx/contracts/remote'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import {
  looksForSomething,
  selectionOn,
  topicsOf,
  type Topic,
} from '@/components/workshop/browse-source.utils'

// The provider whose catalog the page shows; Steam until another is picked, or Wallhaven while Steam is closed
const browseSearchSchema = z.object({
  remote: z.enum(REMOTE_IDS).optional(),
})

export const Route = createFileRoute('/workshop')({
  component: WorkshopPage,
  validateSearch: browseSearchSchema,
})

// Rescans the library, then reads the remote's status, its pages and the library again
const refreshAtom = runtime.fn((_: void, get) =>
  Effect.andThen(
    call('wallpaper.invalidateCache'),
    refetch(get.registry, ['remote.status', 'remote.browse', 'wallpaper.getWallpapers']),
  ),
)

function WorkshopPage() {
  const steam = useAtomValue(rpcQuery('remote.status', { remote: 'steam' }), dataOf)
  const remote =
    Route.useSearch().remote ?? (steam?.state === 'unavailable' ? 'wallhaven' : 'steam')
  const status = useAtomValue(rpcQuery('remote.status', { remote }), dataOf)
  const {
    selectedWallpaper: picked,
    setSelectedWallpaper,
    toggleWallpaper,
  } = useWallpaperSelection()
  const actions = useWallpaperActions(remote)
  const { controls, sort, setSort, filters, toggleFilter } = useBrowseControls(remote)
  const { searchQuery, setSearchQuery, debouncedSearchQuery } =
    useDebouncedWorkshopSearchQuery(remote)
  const { setSelectedUrl } = useWallpaperBackground()
  const [refreshing, refresh] = useAtom(refreshAtom)
  const page = useRef<HTMLDivElement>(null)
  // The source whose whole catalog is shown, from a sort picked on its home view
  const [allOf, setAllOf] = useState<RemoteId | null>(null)

  const topics = controls ? topicsOf(controls) : []
  const looksFor = debouncedSearchQuery.trim() !== '' || looksForSomething(filters)
  const showsAll = looksFor || allOf === remote

  const viewKey = [remote, showsAll, debouncedSearchQuery, JSON.stringify(filters), sort].join('|')
  // What was open is not in the new view, or not in the same place
  const [shownView, setShownView] = useState(viewKey)
  if (shownView !== viewKey) {
    setShownView(viewKey)
    setSelectedWallpaper(null)
  }
  const selected = shownView === viewKey ? selectionOn(picked, remote) : null
  const selectedKey = selected ? wallpaperKey(selected.provider, selected.id) : undefined
  const close = useCallback(() => setSelectedWallpaper(null), [setSelectedWallpaper])

  // Sync selected wallpaper thumbnail as blurred page background
  useEffect(() => {
    setSelectedUrl(selected?.thumbnail ?? null)
  }, [selected, setSelectedUrl])

  const showAll = (all: boolean) => {
    setAllOf(all ? remote : null)
    page.current?.closest('main')?.scrollTo(0, 0)
  }
  const showAllBy = (value: string) => {
    setSort(value)
    showAll(true)
  }
  const isPicked = ({ pick }: Topic) =>
    'search' in pick
      ? searchQuery.trim() === pick.search
      : (filters[pick.field.key]?.includes(pick.value) ?? false)
  const pickedTopic = topics.find(isPicked)
  const pickTopic = (topic: Topic) => {
    const { pick } = topic
    if ('search' in pick) setSearchQuery(isPicked(topic) ? '' : pick.search)
    else toggleFilter(pick.field, pick.value)
  }

  const seeAll = ({ id, query }: RemoteSection) => {
    const topic = topics.find((one) => one.id === id)
    if (query.sort) return showAllBy(query.sort)
    if (topic) pickTopic(topic)
    page.current?.closest('main')?.scrollTo(0, 0)
  }

  return (
    <div ref={page} className="min-h-full px-4">
      <h1 className="sr-only">Browse</h1>
      <WorkshopToolbar
        remote={remote}
        onSort={showAllBy}
        end={
          <IconButton
            icon={RefreshCw}
            aria-label="Refresh"
            title="Refresh"
            disabled={refreshing.waiting}
            onClick={() => refresh()}
            className={cn(refreshing.waiting && '[&>svg]:animate-spin')}
          />
        }
      />
      {status?.state === 'unavailable' ? (
        <WorkshopConnectionPrompt
          remote={remote}
          message={status.message ?? 'Try again in a moment.'}
        />
      ) : (
        controls && (
          <>
            {showsAll ? (
              <div>
                {(pickedTopic || !looksFor) && (
                  <div {...SHIFTS} className="mb-2 flex items-center gap-2">
                    <IconButton
                      icon={ArrowLeft}
                      size="sm"
                      aria-label="Back"
                      title="Back"
                      onClick={() => {
                        if (pickedTopic) pickTopic(pickedTopic)
                        showAll(false)
                      }}
                    />
                    <h2 className="text-xl font-semibold">
                      {pickedTopic?.title ??
                        controls.sorts.find(({ value }) => value === sort)?.label}
                    </h2>
                  </div>
                )}
                <WorkshopBrowseView
                  key={viewKey}
                  remote={remote}
                  searchQuery={debouncedSearchQuery}
                  sortBy={sort}
                  filters={filters}
                  selectedKey={selectedKey}
                  onCardClick={toggleWallpaper}
                  onClose={close}
                  actions={actions}
                />
              </div>
            ) : (
              <WorkshopHome
                key={viewKey}
                remote={remote}
                sections={controls.sections}
                sort={sort}
                filters={filters}
                selectedKey={selectedKey}
                onCardClick={toggleWallpaper}
                onClose={close}
                actions={actions}
                onSeeAll={seeAll}
              />
            )}
          </>
        )
      )}
      <WallpaperActionDialogs actions={actions} />
    </div>
  )
}
