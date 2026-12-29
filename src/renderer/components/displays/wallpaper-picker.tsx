import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { KIND_CAPABILITIES, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { Input } from '@/components/ui/input'
import { VirtualizedWallpaperGrid } from '@/components/wallpaper/virtualized-wallpaper-grid'
import { filterAndSortWallpapers, useWallpapers } from '@/hooks/use-wallpapers'

interface WallpaperPickerProps {
  /** The wallpaper showing now. */
  current?: WallpaperKey
  onPick: (wallpaper: Wallpaper) => void
}

/**
 * The library with a search, for a dialog of a set height. The search and sort
 * are its own: the filter bar's are saved, and shared with the library page. In window mode it lists
 * only what can open in the window.
 */
export function WallpaperPicker({ current, onPick }: WallpaperPickerProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const { offered, isLoading, compatibilityMap, appSettings } = useWallpapers()
  const windowMode = appSettings?.windowMode ?? false

  const shown = useMemo(
    () =>
      filterAndSortWallpapers(
        windowMode ? offered.filter(({ kind }) => KIND_CAPABILITIES[kind].windowed) : offered,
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
    [offered, searchQuery, windowMode],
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
          isSelected={(wallpaper) => wallpaperKey(wallpaper.provider, wallpaper.id) === current}
          onCardClick={onPick}
          emptyMessage="No wallpapers found"
          emptySubMessage={searchQuery ? 'Try a different search term' : 'Install wallpapers first'}
        />
      </div>
    </>
  )
}
