import { useAtomValue } from '@effect/atom-react'
import { motion } from 'framer-motion'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { type Wallpaper } from './wallpaper-card'
import { GridHeader } from './wallpaper-grid-header'
import { ExpandingWallpaperGrid } from './expanding-wallpaper-grid'
import { AlertCircle, Blocks } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useWallpaperSearch } from '@/contexts/wallpaper-search-context'
import { useWallpaperBackground } from '@/contexts/wallpaper-background-context'
import { useWallpaperColors } from '@/hooks/use-wallpaper-colors'
import { useWallpapers, countTags, filterAndSortWallpapers } from '@/hooks/use-wallpapers'
import { useWallpaperSelection } from '@/hooks/use-wallpaper-selection'
import { useWallpaperActions } from '@/hooks/use-wallpaper-actions'
import { useMemo, useEffect } from 'react'
import { unsubscribedWorkshopIdsAtom } from '@/contexts/atoms/workshop-atoms'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { WallpaperActionDialogs } from './wallpaper-action-dialogs'

export function WallpaperGrid() {
  const { selectedWallpaper, setSelectedWallpaper, toggleWallpaper } = useWallpaperSelection()
  const selectedKey = selectedWallpaper
    ? wallpaperKey(selectedWallpaper.provider, selectedWallpaper.id)
    : undefined
  const actions = useWallpaperActions()
  const unsubscribedWorkshopIds = useAtomValue(unsubscribedWorkshopIdsAtom)
  const {
    searchQuery,
    filterType,
    filterAgeRating,
    filterTags,
    filterResolution,
    sortBy,
    sortOrder,
    setAvailableTags,
    setAvailableResolutions,
    filterCompatibility,
    filterColor,
  } = useWallpaperSearch()
  const { setSelectedUrl } = useWallpaperBackground()

  const {
    rawWallpapers,
    wallpapers: transformedWallpapers,
    isLoading,
    isFetching,
    error,
    refetch,
    compatibilityMap,
    appSettings,
  } = useWallpapers()

  const { colors, isReadingColors } = useWallpaperColors(
    transformedWallpapers,
    filterColor.length > 0,
  )

  // Filter and sort wallpapers
  const filterOptions = useMemo(
    () => ({
      searchQuery,
      filterType,
      filterAgeRating,
      filterTags,
      filterResolution,
      filterCompatibility,
      filterColor,
      sortBy,
      sortOrder,
      compatibilityMap,
      colors,
    }),
    [
      searchQuery,
      filterType,
      filterAgeRating,
      filterTags,
      filterResolution,
      filterCompatibility,
      filterColor,
      sortBy,
      sortOrder,
      compatibilityMap,
      colors,
    ],
  )
  const visibleWallpapers = useMemo(
    () =>
      transformedWallpapers.filter(
        (wallpaper) => !unsubscribedWorkshopIds.has(wallpaper.workshopId ?? wallpaper.id),
      ),
    [transformedWallpapers, unsubscribedWorkshopIds],
  )
  const filteredWallpapers: Wallpaper[] = useMemo(
    () => filterAndSortWallpapers(visibleWallpapers, filterOptions),
    [visibleWallpapers, filterOptions],
  )
  // One opened from elsewhere, or before a filter that hides it, still needs a place to be open in
  const wallpapers = useMemo(
    () =>
      selectedWallpaper &&
      !filteredWallpapers.some(({ provider, id }) => wallpaperKey(provider, id) === selectedKey)
        ? [selectedWallpaper, ...filteredWallpapers]
        : filteredWallpapers,
    [filteredWallpapers, selectedWallpaper, selectedKey],
  )
  const tagCounts = useMemo(
    () => countTags(visibleWallpapers, filterOptions),
    [visibleWallpapers, filterOptions],
  )

  // Sync selected wallpaper thumbnail as blurred page background
  useEffect(() => {
    setSelectedUrl(selectedWallpaper?.thumbnail ?? null)
  }, [selectedWallpaper, setSelectedUrl])

  // Open details card when navigated here with ?wallpaper=<path> (e.g. from the status bar)
  const { wallpaper: requestedPath } = useSearch({ from: '/' })
  const navigate = useNavigate()

  const requestedWallpaper = useMemo(
    () => transformedWallpapers.find((w) => w.path === requestedPath) ?? null,
    [requestedPath, transformedWallpapers],
  )

  useEffect(() => {
    if (!requestedWallpaper) return
    setSelectedWallpaper(requestedWallpaper)

    // Clear the param so closing the card or re-clicking works as expected
    void navigate({ to: '/', search: {}, replace: true })
  }, [requestedWallpaper, setSelectedWallpaper, navigate])

  // Extract and set available tags from raw data (before filtering)
  useEffect(() => {
    if (!rawWallpapers) return

    const { tags, resolutions } = rawWallpapers.reduce(
      (acc, item) => {
        if (item.tags) acc.tags.push(...item.tags)

        acc.resolutions.push(
          !item.resolution.height || !item.resolution.width
            ? 'Unknown'
            : `${item.resolution.width}x${item.resolution.height}`,
        )

        return acc
      },
      {
        tags: [] as string[],
        resolutions: [] as string[],
      },
    )

    const uniqueTags = [...new Set(tags)].toSorted()
    const uniqueResolutions = [...new Set(resolutions)].toSorted((a, b) => {
      if (a === 'Unknown') return -1
      if (b === 'Unknown') return 1

      const [widthA, heightA] = a.split('x')
      const [widthB, heightB] = b.split('x')
      return parseInt(widthB) * parseInt(heightB) - parseInt(widthA) * parseInt(heightA)
    })
    setAvailableTags(uniqueTags)
    setAvailableResolutions(uniqueResolutions)
  }, [rawWallpapers, setAvailableTags, setAvailableResolutions])

  const handleRefresh = () => {
    void refetch()
  }

  // Error state
  if (error) {
    return (
      <div className="flex h-full flex-col">
        <GridHeader onRefresh={handleRefresh} isLoading={isFetching} />
        <motion.div
          className="text-destructive flex flex-col items-center justify-center py-20"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
        >
          <AlertCircle className="mb-4 size-8" />
          <p className="font-medium">Failed to load wallpapers</p>
          <p className="text-muted-foreground mt-1 text-sm">{error.message}</p>
        </motion.div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <GridHeader onRefresh={handleRefresh} isLoading={isFetching} tagCounts={tagCounts} />

      <ExpandingWallpaperGrid
        wallpapers={wallpapers}
        isLoading={isLoading || (isReadingColors && wallpapers.length === 0)}
        compatibilityMap={compatibilityMap}
        showCompatibilityDot={appSettings?.showCompatibilityDot ?? true}
        selectedKey={selectedKey}
        onCardClick={toggleWallpaper}
        onClose={() => setSelectedWallpaper(null)}
        actions={actions}
        emptyMessage="No wallpapers found"
        emptySubMessage={
          searchQuery
            ? 'Try a different search term'
            : 'Install wallpapers from Steam Workshop via Wallpaper Engine'
        }
        emptyAction={
          // Only an empty library, not one a search or filter hides, points to the providers
          transformedWallpapers.length > 0 ? undefined : (
            <Button variant="outline" size="sm" onClick={() => navigate({ to: '/settings' })}>
              <Blocks />
              Providers
            </Button>
          )
        }
      />
      <WallpaperActionDialogs actions={actions} />
    </div>
  )
}
