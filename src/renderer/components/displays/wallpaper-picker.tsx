import { useMemo, useState } from 'react'
import { KIND_CAPABILITIES, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { SearchInput } from '@/components/search-input'
import { VirtualizedWallpaperGrid } from '@/components/wallpaper/virtualized-wallpaper-grid'
import { filterAndSortWallpapers, useWallpapers } from '@/hooks/use-wallpapers'

interface WallpaperPickerProps {
  /** The folder of the wallpaper showing now. */
  currentPath?: string
  onPick: (wallpaper: Wallpaper) => void
}

/**
 * The library with a search, for a dialog of a set height. The search and sort
 * are its own, so the library page's stay as they were. In window mode it lists
 * only what can open in the window.
 */
export function WallpaperPicker({ currentPath, onPick }: WallpaperPickerProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const { wallpapers, isLoading, compatibilityMap, appSettings } = useWallpapers()
  const windowMode = appSettings?.windowMode ?? false

  const shown = useMemo(
    () =>
      filterAndSortWallpapers(
        windowMode ? wallpapers.filter(({ kind }) => KIND_CAPABILITIES[kind].windowed) : wallpapers,
        {
          searchQuery,
          filterType: [],
          filterAgeRating: [],
          filterTags: [],
          filterResolution: [],
          filterCompatibility: [],
          sortBy: 'recent',
          sortOrder: 'desc',
        },
      ),
    [wallpapers, searchQuery, windowMode],
  )

  return (
    <>
      <SearchInput
        placeholder="Search wallpapers..."
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
      />
      <div className="scrollbar-styled min-h-0 flex-1 overflow-y-auto p-1">
        <VirtualizedWallpaperGrid
          wallpapers={shown}
          isLoading={isLoading}
          compatibilityMap={compatibilityMap}
          showCompatibilityDot={appSettings?.showCompatibilityDot ?? true}
          density={appSettings?.wallpaperGridDensity}
          isSelected={(wallpaper) => wallpaper.path === currentPath}
          onCardClick={onPick}
          emptyMessage="No wallpapers found"
          emptySubMessage={searchQuery ? 'Try a different search term' : 'Install wallpapers first'}
          // The card takes the pointer; this makes it reachable from the keyboard
          renderCardOverlay={(wallpaper) => (
            <button
              type="button"
              aria-label={`Show ${wallpaper.title}`}
              onClick={() => onPick(wallpaper)}
              className="focus-visible:ring-ring pointer-events-none absolute inset-0 rounded-xl outline-none focus-visible:ring-[3px]"
            />
          )}
        />
      </div>
    </>
  )
}
