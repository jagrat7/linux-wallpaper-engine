import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, Star, Store } from 'lucide-react'
import { useMutation, useQueries, useQuery } from '@tanstack/react-query'
import { WallpaperGridLayout } from '@/components/wallpaper/wallpaper-grid-layout'
import { WorkshopConnectionPrompt } from '@/components/workshop/workshop-connection-prompt'
import { WorkshopDiscoverSection } from '@/components/workshop/workshop-discover-section'
import { WorkshopPagination } from '@/components/workshop/workshop-pagination'
import { IconButton } from '@/components/ui/icon-button'
import { Skeleton } from '@/components/ui/skeleton'
import { invalidate, queryClient, rpcKey, rpcMutation, rpcQuery } from '@/lib/rpc'
import { cn, toWallpaper } from '@/lib/utils'
import { useGlass } from '@/hooks/use-glass'
import { encodeWorkshopCursor } from '../../../shared/utils/workshop-cursor'
import type { BrowseQuery, RemoteId, RemoteSection } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import {
  DEFAULT_FAVORITE_DISCOVER_SECTION_IDS,
  DISCOVER_SECTION_LIMIT,
} from '@wallpaperx/contracts/workshop'
import {
  DISCOVER_SECTION_BATCH_SIZE,
  SKELETON_CARDS_PER_SECTION,
  SKELETON_SECTION_COUNT,
} from '@wallpaperx/contracts/grid'

interface WorkshopDiscoverViewProps {
  remote: RemoteId
  sortBy: string | undefined
  filters: Record<string, string[]>
  selectedId: string | undefined
  onCardClick: (w: Wallpaper) => void
  columns: number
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
  selectedId,
  onCardClick,
  columns,
}: WorkshopDiscoverViewProps) {
  const glass = useGlass()
  const [visibleSectionCount, setVisibleSectionCount] = useState(DISCOVER_SECTION_BATCH_SIZE)
  const [focusedSectionId, setFocusedSectionId] = useState<string | null>(null)
  const [focusedPage, setFocusedPage] = useState(1)

  const { data: settings } = useQuery(rpcQuery('settings.get'))
  const favoriteSectionIds =
    settings?.favoriteDiscoverSectionIds ?? DEFAULT_FAVORITE_DISCOVER_SECTION_IDS

  const { data: controls } = useQuery(rpcQuery('remote.controls', { remote }))
  const { data: remoteStatus } = useQuery(rpcQuery('remote.status', { remote }))
  const isUnavailable = remoteStatus?.state === 'unavailable'

  const updateSettings = useMutation({
    ...rpcMutation('settings.update'),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: rpcKey('settings.get') })
      const previousSettings = queryClient.getQueryData(rpcQuery('settings.get').queryKey)
      queryClient.setQueryData(rpcQuery('settings.get').queryKey, (currentSettings) => {
        if (!currentSettings) return currentSettings
        return { ...currentSettings, ...input }
      })
      return { previousSettings }
    },
    onError: (_error, _input, context) => {
      if (context?.previousSettings) {
        queryClient.setQueryData(rpcQuery('settings.get').queryKey, context.previousSettings)
      }
    },
    onSettled: () => {
      void invalidate('settings.get')
    },
  })

  const onToggleFavoriteSection = (sectionId: string) => {
    const next = favoriteSectionIds.includes(sectionId)
      ? favoriteSectionIds.filter((id: string) => id !== sectionId)
      : [...favoriteSectionIds, sectionId]
    updateSettings.mutate({ favoriteDiscoverSectionIds: next })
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

  const sectionQueries = useQueries({
    queries: visibleDefs.map((section) => ({
      ...rpcQuery('remote.browse', {
        remote,
        query: buildSectionQuery(section, sortBy, filters, { limit: DISCOVER_SECTION_LIMIT }),
      }),
      enabled: !isUnavailable && !isFocused,
      retry: false,
    })),
  })

  const focusedQuery = useMemo(
    () =>
      focusedSection
        ? buildSectionQuery(focusedSection, sortBy, filters, {
            cursor: encodeWorkshopCursor(focusedPage),
          })
        : {},
    [focusedSection, sortBy, filters, focusedPage],
  )

  const {
    data: focusedData,
    error: focusedError,
    isFetching: isFocusedFetching,
  } = useQuery({
    ...rpcQuery('remote.browse', { remote, query: focusedQuery }),
    enabled: !isUnavailable && isFocused,
    retry: false,
  })

  const loadMoreRef = useRef<HTMLDivElement | null>(null)

  const hasMore = visibleSectionCount < orderedSections.length
  const anyLoading = sectionQueries.some((query) => query.isLoading)
  const firstOverviewError = sectionQueries.find((query) => query.error)?.error ?? null
  const loadedSections = visibleDefs.flatMap((section, index) => {
    const result = sectionQueries[index]?.data
    if (!result || result.items.length === 0) return []
    return [
      {
        id: section.id,
        title: section.title,
        wallpapers: result.items.map((item) => toWallpaper(item, remote)),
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
    !isFocused &&
    (!controls || (sectionQueries.length > 0 && sectionQueries.every((query) => query.isLoading)))

  if (isInitialLoading) {
    return (
      <div className="space-y-10">
        {Array.from({ length: SKELETON_SECTION_COUNT }).map((_, index) => (
          <div key={index} className="space-y-4">
            <div className="space-y-2">
              <div className="border-border flex items-center justify-between gap-3 border-b pb-2">
                <div className="flex items-baseline gap-3">
                  <Skeleton className="h-7 w-40" />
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
            <div
              className="grid gap-4"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: SKELETON_CARDS_PER_SECTION }).map((__, skeletonIndex) => (
                <Skeleton key={skeletonIndex} className="aspect-[4/3] rounded-xl" />
              ))}
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (isFocused) {
    const focusedWallpapers = focusedData?.items.map((item) => toWallpaper(item, remote)) ?? []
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
          selectedId={selectedId}
          onCardClick={onCardClick}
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
        selectedId={selectedId}
        onCardClick={onCardClick}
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
          wallpapers={section.wallpapers}
          totalResults={section.totalResults}
          isFavorite={favoriteSectionIds.includes(section.id)}
          selectedId={selectedId}
          onCardClick={onCardClick}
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
