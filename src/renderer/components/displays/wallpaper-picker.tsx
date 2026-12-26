import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { KIND_CAPABILITIES, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { Input } from '@/components/ui/input'
import { VirtualizedWallpaperGrid } from '@/components/wallpaper/virtualized-wallpaper-grid'
import { filterAndSortWallpapers, useWallpapers } from '@/hooks/use-wallpapers'

interface WallpaperPickerProps {
  /** The folder of the wallpaper showing now. */
  currentPath?: string
  onPick: (wallpaper: Wallpaper) => void
}

/**
 * The library with a search, for a dialog of a set height. The search and sort
 * are its own: the filter bar's are saved, and shared with the library page. In window mode it lists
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
          filterColor: [],
          sortBy: 'recent',
          sortOrder: 'desc',
        },
      ),
    [wallpapers, searchQuery, windowMode],
  )

  return (
    <>
      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
        <Input
          placeholder="Search wallpapers..."
          aria-label="Search wallpapers"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          className="pl-9"
        />
      </div>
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
        />
      </div>
    </>
  )
}
