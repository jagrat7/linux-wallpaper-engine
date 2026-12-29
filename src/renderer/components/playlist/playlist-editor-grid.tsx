import { Check, CheckCheck, XCircle } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { LibraryFilterBar } from '../wallpaper/library-filter-bar'
import {
  VirtualizedWallpaperGrid,
  type VirtualizedWallpaperGridHandle,
} from '../wallpaper/virtualized-wallpaper-grid'
import { WallpaperGridShell } from '../wallpaper/wallpaper-grid-shell'
import { PlaylistPanel } from './playlist-panel'
import type { Playlist } from '@wallpaperx/contracts/playlist'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { useWallpaperColors } from '@/hooks/use-wallpaper-colors'
import { useWallpapers, countTags, filterAndSortWallpapers } from '@/hooks/use-wallpapers'
import { useWallpaperSearch } from '@/contexts/wallpaper-search-context'
import { usePlaylistEditor } from '@/hooks/use-playlist-editor'
import { wallpapersByKey } from '@/lib/utils'
import { useMemo, useCallback, useState, useRef } from 'react'

const PANEL_RESIZE = { label: 'Resize playlist', storageKey: 'playlist-panel-width' }

interface PlaylistEditorGridProps {
  editPlaylist?: Playlist | null
}

export function PlaylistEditorGrid({ editPlaylist }: PlaylistEditorGridProps) {
  const {
    searchQuery,
    filterType,
    filterAgeRating,
    filterTags,
    filterResolution,
    sortBy,
    sortOrder,
    filterCompatibility,
    filterColor,
  } = useWallpaperSearch()
  const [navigateError, setNavigateError] = useState<string | null>(null)
  const gridRef = useRef<VirtualizedWallpaperGridHandle>(null)
  const {
    wallpapers: transformedWallpapers,
    offered,
    theme,
    themes,
    isLoading,
    compatibilityMap,
    appSettings,
  } = useWallpapers()

  const { colors, isReadingColors } = useWallpaperColors(offered, filterColor.length > 0)

  const editor = usePlaylistEditor(editPlaylist)

  // Apply search-context filters and sorting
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
  const filteredWallpapers = useMemo(
    () => filterAndSortWallpapers(offered, filterOptions),
    [offered, filterOptions],
  )
  const tagCounts = useMemo(() => countTags(offered, filterOptions), [offered, filterOptions])

  const isSelected = useCallback(
    (wallpaper: Wallpaper) =>
      editor.selectedSet.has(wallpaperKey(wallpaper.provider, wallpaper.id)),
    [editor.selectedSet],
  )

  const installed = useMemo(() => wallpapersByKey(transformedWallpapers), [transformedWallpapers])

  const desktopTheme = useMemo(
    () => ({
      name: theme,
      wallpapers: offered.filter(({ provider }) => provider === 'theme'),
      all: themes,
    }),
    [theme, offered, themes],
  )

  const scrollToWallpaper = (id: WallpaperKey) => {
    const wallpaper = installed.get(id)
    if (wallpaper && filteredWallpapers.includes(wallpaper)) {
      setNavigateError(null)
      gridRef.current?.scrollToPath(wallpaper.path)
      return
    }
    setNavigateError(
      wallpaper
        ? 'This wallpaper is hidden by your current filters. Adjust filters to find it.'
        : 'This wallpaper is not installed. Reinstall it, or remove it from the playlist.',
    )
  }

  // True when every currently-visible wallpaper is already selected
  const allFilteredSelected = useMemo(
    () => filteredWallpapers.length > 0 && filteredWallpapers.every(isSelected),
    [filteredWallpapers, isSelected],
  )

  // Stable overlay renderer — only re-creates when selection changes
  const renderCardOverlay = useCallback(
    (wallpaper: Wallpaper) => {
      if (!isSelected(wallpaper)) return null
      return (
        <div className="bg-primary ring-primary-foreground/30 animate-in zoom-in-50 fade-in pointer-events-none absolute top-2 left-2 flex size-6 items-center justify-center rounded-full shadow-md ring-2 shadow-black/30 duration-150 ease-out motion-reduce:animate-none">
          <Check className="text-primary-foreground size-3.5" strokeWidth={3} />
        </div>
      )
    },
    [isSelected],
  )

  const visibleIds = () => filteredWallpapers.map((w) => wallpaperKey(w.provider, w.id))

  return (
    // Reaches under the bottom bar, so the playlist can be as tall as the window
    <div className="-mb-(--bottom-bar-space) flex min-h-[calc(100%+var(--bottom-bar-space))] flex-col">
      <h1 className="sr-only">{editor.isEditing ? 'Edit Playlist' : 'New Playlist'}</h1>

      {/* Search + filters + select-all */}
      <LibraryFilterBar
        tagCounts={tagCounts}
        start={
          <IconButton
            icon={allFilteredSelected ? XCircle : CheckCheck}
            size="sm"
            pressed={allFilteredSelected}
            onClick={() =>
              allFilteredSelected
                ? editor.removeWallpapers(visibleIds())
                : editor.addWallpapers(visibleIds())
            }
            title={allFilteredSelected ? 'Deselect All' : 'Select All'}
          />
        }
      />

      <WallpaperGridShell
        resize={PANEL_RESIZE}
        details={
          <PlaylistPanel
            editor={editor}
            installed={installed}
            theme={desktopTheme}
            onPick={scrollToWallpaper}
            pickError={navigateError}
            setPickError={setNavigateError}
          />
        }
      >
        {(columns, width) => (
          <div className="pb-(--bottom-bar-space)">
            <VirtualizedWallpaperGrid
              ref={gridRef}
              wallpapers={filteredWallpapers}
              isLoading={isLoading || (isReadingColors && filteredWallpapers.length === 0)}
              compatibilityMap={compatibilityMap}
              showCompatibilityDot={appSettings?.showCompatibilityDot ?? true}
              columns={columns}
              width={width}
              isSelected={isSelected}
              onCardClick={editor.handleToggleWallpaper}
              emptyMessage="No wallpapers found"
              emptySubMessage={
                searchQuery ? 'Try a different search term' : 'Install wallpapers first'
              }
              renderCardOverlay={renderCardOverlay}
            />
          </div>
        )}
      </WallpaperGridShell>
    </div>
  )
}
