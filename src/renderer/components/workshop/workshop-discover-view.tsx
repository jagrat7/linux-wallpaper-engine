import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, Star, Store } from 'lucide-react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Atom } from 'effect/reactivity'
import { WallpaperGridLayout } from '@/components/wallpaper/wallpaper-grid-layout'
import { WallpaperGridSkeleton } from '@/components/wallpaper/wallpaper-grid-skeleton'
import { WorkshopConnectionPrompt } from '@/components/workshop/workshop-connection-prompt'
import { WorkshopDiscoverSection } from '@/components/workshop/workshop-discover-section'
import { WorkshopPagination } from '@/components/workshop/workshop-pagination'
import { IconButton } from '@/components/ui/icon-button'
import { Skeleton } from '@/components/ui/skeleton'
import { dataOf, errorOf, isLoading, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn, toWallpaper } from '@/lib/utils'
import { useGlass } from '@/hooks/use-glass'
import { encodeWorkshopCursor } from '../../../shared/utils/workshop-cursor'
import type { BrowseQuery, RemoteId, RemoteSection } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { AppSettings } from '@wallpaperx/contracts/app'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import {
  DEFAULT_FAVORITE_DISCOVER_SECTION_IDS,
  DISCOVER_SECTION_LIMIT,
} from '@wallpaperx/contracts/workshop'
import {
  DISCOVER_SECTION_BATCH_SIZE,
  DISCOVER_SECTION_ROWS,
  SKELETON_SECTION_COUNT,
} from '@wallpaperx/contracts/grid'

const updateSettingsAtom = rpcMutation('settings.update', {
  optimistic: (input) => [
    rpcQuery('settings.get'),
    (current: AppSettings | undefined) => current && { ...current, ...input },
  ],
})

// The overview's sections, read together; equal inputs share one atom
const sectionsAtom = Atom.family(
  ({ remote, queries, enabled }: { remote: RemoteId; queries: BrowseQuery[]; enabled: boolean }) =>
    Atom.make((get) =>
      queries.map((query) =>
        get(rpcQuery('remote.browse', { remote, query }, { enabled, retry: false })),
      ),
    ),
)

interface WorkshopDiscoverViewProps {
  remote: RemoteId
  sortBy: string | undefined
  filters: Record<string, string[]>
  selectedKey: WallpaperKey | undefined
  onCardClick: (w: Wallpaper) => void
  actions: WallpaperActions
  columns: number
  /** The columns without the details panel. A section fills its rows with this many. */
  fullColumns: number
}

function shuffleSections(sections: readonly RemoteSection[]): RemoteSection[] {
  const result = [...sections]
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const current = result[i]
    result[i] = result[j]
    result[j] = current
  }
  return result
}

function buildSectionQuery(
  section: RemoteSection,
  sortBy: string | undefined,
  filters: Record<string, string[]>,
  extra: Pick<BrowseQuery, 'cursor' | 'limit'> = {},
): BrowseQuery {
  const mergedFilters = { ...filters, ...section.query.filters }
  return {
    ...section.query,
    sort: section.query.sort ?? sortBy,
    filters: Object.keys(mergedFilters).length > 0 ? mergedFilters : undefined,
    ...extra,
  }
}

export function WorkshopDiscoverView({
  remote,
  sortBy,
  filters,
  selectedKey,
  onCardClick,
  actions,
  columns,
  fullColumns,
}: WorkshopDiscoverViewProps) {
  const glass = useGlass()
  const [visibleSectionCount, setVisibleSectionCount] = useState(DISCOVER_SECTION_BATCH_SIZE)
  const [focusedSectionId, setFocusedSectionId] = useState<string | null>(null)
  const [focusedPage, setFocusedPage] = useState(1)

  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const favoriteSectionIds =
    settings?.favoriteDiscoverSectionIds ?? DEFAULT_FAVORITE_DISCOVER_SECTION_IDS

  const controls = useAtomValue(rpcQuery('remote.controls', { remote }), dataOf)
  const remoteStatus = useAtomValue(rpcQuery('remote.status', { remote }), dataOf)
  const isUnavailable = remoteStatus?.state === 'unavailable'

  const updateSettings = useAtomSet(updateSettingsAtom)

  const onToggleFavoriteSection = (sectionId: string) => {
    const next = favoriteSectionIds.includes(sectionId)
      ? favoriteSectionIds.filter((id: string) => id !== sectionId)
      : [...favoriteSectionIds, sectionId]
    updateSettings({ favoriteDiscoverSectionIds: next })
  }

  const shuffledSections = useMemo(() => {
    const all = controls?.sections ?? []
    const pinned = all.filter((section) => section.query.sort !== undefined)
    const curated = all.filter((section) => section.query.sort === undefined)
    return [...pinned, ...shuffleSections(curated)]
  }, [controls])

  const orderedSections = useMemo(() => {
    const favoriteSet = new Set(favoriteSectionIds)
    const favorites = shuffledSections.filter((section) => favoriteSet.has(section.id))
    const rest = shuffledSections.filter((section) => !favoriteSet.has(section.id))
    return [...favorites, ...rest]
  }, [shuffledSections, favoriteSectionIds])

  const focusedSection = useMemo(
    () =>
      focusedSectionId
        ? (orderedSections.find((section) => section.id === focusedSectionId) ?? null)
        : null,
    [orderedSections, focusedSectionId],
  )
  const isFocused = focusedSection !== null

  const visibleDefs = useMemo(
    () => (isFocused ? [] : orderedSections.slice(0, visibleSectionCount)),
    [isFocused, orderedSections, visibleSectionCount],
  )

  const sectionQueries = useAtomValue(
    sectionsAtom({
      remote,
      queries: visibleDefs.map((section) =>
        buildSectionQuery(section, sortBy, filters, { limit: DISCOVER_SECTION_LIMIT }),
      ),
      enabled: !isUnavailable && !isFocused,
    }),
  )

  const focusedQuery = useMemo(
    () =>
      focusedSection
        ? buildSectionQuery(focusedSection, sortBy, filters, {
            cursor: encodeWorkshopCursor(focusedPage),
          })
        : {},
    [focusedSection, sortBy, filters, focusedPage],
  )

  const focusedResult = useAtomValue(
    rpcQuery(
      'remote.browse',
      { remote, query: focusedQuery },
      { enabled: !isUnavailable && isFocused, retry: false },
    ),
  )
  const focusedData = dataOf(focusedResult)
  const focusedError = errorOf(focusedResult)
  const isFocusedFetching = focusedResult.waiting

  const focusedWallpapers = useMemo(
    () => focusedData?.items.map((item) => toWallpaper(item, remote)) ?? [],
    [focusedData, remote],
  )

  const loadMoreRef = useRef<HTMLDivElement | null>(null)

  const hasMore = visibleSectionCount < orderedSections.length
  const anyLoading = sectionQueries.some(isLoading)
  const firstOverviewError = sectionQueries.map(errorOf).find(Boolean) ?? null
  const loadedSections = visibleDefs.flatMap((section, index) => {
    const result = sectionQueries[index] && dataOf(sectionQueries[index])
    if (!result || result.items.length === 0) return []
    return [
      {
        id: section.id,
        title: section.title,
        items: result.items,
        totalResults: result.total ?? result.items.length,
      },
    ]
  })

  const shouldAdvance =
    !isFocused && !isUnavailable && !firstOverviewError && hasMore && !anyLoading

  useEffect(() => {
    const node = loadMoreRef.current
    if (!node || !shouldAdvance) return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        setVisibleSectionCount((current) =>
          Math.min(current + DISCOVER_SECTION_BATCH_SIZE, orderedSections.length),
        )
      },
      { rootMargin: '360px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [shouldAdvance, orderedSections.length])

  const onSeeMore = (sectionId: string) => {
    setFocusedSectionId(sectionId)
    setFocusedPage(1)
  }

  const onExitFocus = () => {
    setFocusedSectionId(null)
    setFocusedPage(1)
  }

  const activeError = isFocused ? focusedError : firstOverviewError

  if (isUnavailable || activeError) {
    return (
      <WorkshopConnectionPrompt
        remote={remote}
        message={
          remoteStatus?.message ??
          activeError?.message ??
          'Start Steam app to browse Workshop items.'
        }
      />
    )
  }

  const isInitialLoading =
    !isFocused && (!controls || (sectionQueries.length > 0 && sectionQueries.every(isLoading)))

  if (isInitialLoading) {
    return (
      <div className="space-y-10">
        {Array.from({ length: SKELETON_SECTION_COUNT }).map((_, index) => (
          <div key={index} className="space-y-4">
            <div className="space-y-2">
              <div className="border-border flex items-center justify-between gap-3 border-b pb-2">
                <div className="flex items-baseline gap-3">
                  <Skeleton className="h-6 w-40" />
                  <span className="text-muted-foreground text-xs">
                    See more <ArrowDown className="inline-block size-3" />
                  </span>
                </div>
                <IconButton
                  icon={Star}
                  size="sm"
                  disabled
                  aria-label="Add to favorites"
                  title="Add to favorites"
                />
              </div>
            </div>
            <WallpaperGridSkeleton columns={columns} rows={DISCOVER_SECTION_ROWS} />
          </div>
        ))}
      </div>
    )
  }

  if (isFocused) {
    return (
      <div className="space-y-4">
        <div className="border-border flex items-center justify-between gap-3 border-b pb-2">
          <div className="flex items-center gap-3">
            <IconButton
              icon={ArrowLeft}
              size="sm"
              onClick={onExitFocus}
              aria-label="Back to categories"
              title="Back to categories"
            />
            <h2 className="text-xl font-semibold">{focusedSection.title}</h2>
          </div>
        </div>

        <WallpaperGridLayout
          wallpapers={focusedWallpapers}
          isLoading={isFocusedFetching}
          showCompatibilityDot={false}
          selectedKey={selectedKey}
          onCardClick={onCardClick}
          actions={actions}
          columns={columns}
          emptyIcon={Store}
          emptyMessage="No wallpapers in this category"
        />

        {focusedData && focusedWallpapers.length > 0 && (
          <WorkshopPagination
            page={focusedPage}
            totalResults={focusedData.total ?? focusedWallpapers.length}
            resultsPerPage={focusedData.pageSize ?? focusedWallpapers.length}
            hasNextPage={Boolean(focusedData.nextCursor)}
            isFetching={isFocusedFetching}
            onPageChange={setFocusedPage}
          />
        )}
      </div>
    )
  }

  if (!anyLoading && !hasMore && loadedSections.length === 0) {
    return (
      <WallpaperGridLayout
        wallpapers={[]}
        isLoading={false}
        showCompatibilityDot={false}
        selectedKey={selectedKey}
        onCardClick={onCardClick}
        actions={actions}
        columns={columns}
        emptyIcon={Store}
        emptyMessage="No discover categories found"
        emptySubMessage="Try adjusting your workshop filters"
      />
    )
  }

  return (
    <div className="space-y-10">
      {loadedSections.map((section) => (
        <WorkshopDiscoverSection
          key={section.id}
          id={section.id}
          title={section.title}
          remote={remote}
          items={section.items}
          limit={fullColumns * DISCOVER_SECTION_ROWS}
          totalResults={section.totalResults}
          isFavorite={favoriteSectionIds.includes(section.id)}
          selectedKey={selectedKey}
          onCardClick={onCardClick}
          actions={actions}
          onFavoriteToggle={onToggleFavoriteSection}
          onSeeMore={onSeeMore}
          columns={columns}
        />
      ))}

      {(hasMore || anyLoading) && (
        <div ref={loadMoreRef} className="flex justify-center py-2">
          <div
            className={cn(
              glass,
              'text-muted-foreground rounded-full px-4 py-2 text-xs font-medium tracking-[0.24em] uppercase',
            )}
          >
            Loading more categories
          </div>
        </div>
      )}
    </div>
  )
}
