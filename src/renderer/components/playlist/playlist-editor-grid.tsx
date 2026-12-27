import { ArrowLeft, Save, Check, CheckCheck, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { LibraryFilterBar } from '../wallpaper/library-filter-bar'
import {
  VirtualizedWallpaperGrid,
  type VirtualizedWallpaperGridHandle,
} from '../wallpaper/virtualized-wallpaper-grid'
import { DayNightSettings } from './day-night-settings'
import { PlaylistSettingsBar } from './playlist-settings-bar'
import { SelectedChips } from './selected-chips'
import type { Playlist } from '@wallpaperx/contracts/playlist'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { parseWallpaperKey, wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import { useWallpaperColors } from '@/hooks/use-wallpaper-colors'
import { useWallpapers, countTags, filterAndSortWallpapers } from '@/hooks/use-wallpapers'
import { useWallpaperSearch } from '@/contexts/wallpaper-search-context'
import { usePlaylistEditor } from '@/hooks/use-playlist-editor'
import { useMemo, useCallback, useState, useRef } from 'react'
import { ErrorMessage } from '@/components/error-message'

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
    isLoading,
    compatibilityMap,
    appSettings,
  } = useWallpapers()

  const { colors, isReadingColors } = useWallpaperColors(
    transformedWallpapers,
    filterColor.length > 0,
  )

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
    () => filterAndSortWallpapers(transformedWallpapers, filterOptions),
    [transformedWallpapers, filterOptions],
  )
  const tagCounts = useMemo(
    () => countTags(transformedWallpapers, filterOptions),
    [transformedWallpapers, filterOptions],
  )

  const isSelected = useCallback(
    (wallpaper: Wallpaper) =>
      editor.selectedSet.has(wallpaperKey(wallpaper.provider, wallpaper.id)),
    [editor.selectedSet],
  )

  // The playlist's items in order, as chips. One not installed is named by its id
  const selectedChips = useMemo(() => {
    const byId = new Map(transformedWallpapers.map((w) => [wallpaperKey(w.provider, w.id), w]))
    return [...new Set(editor.selectedIds)].map((id) => {
      const wallpaper = byId.get(id)
      return wallpaper
        ? { id, title: wallpaper.title, installed: true }
        : { id, title: parseWallpaperKey(id)?.id ?? id, installed: false }
    })
  }, [transformedWallpapers, editor.selectedIds])

  const handleNavigateToWallpaper = useCallback(
    (id: WallpaperKey) => {
      const wallpaper = transformedWallpapers.find((w) => wallpaperKey(w.provider, w.id) === id)
      if (!wallpaper) {
        setNavigateError(
          'This wallpaper is not installed. Reinstall it, or remove it from the playlist.',
        )
        return
      }
      if (!filteredWallpapers.includes(wallpaper)) {
        setNavigateError(
          'This wallpaper is hidden by your current filters. Adjust filters to find it.',
        )
        return
      }

      setNavigateError(null)
      gridRef.current?.scrollToPath(wallpaper.path)
    },
    [transformedWallpapers, filteredWallpapers],
  )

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
    <div className="flex h-full flex-col">
      <div className="mb-6 space-y-4">
        {/* Header */}
        <div className="flex flex-row items-center justify-between">
          <div className="flex items-center gap-4">
            <Button variant="ghost" size="icon-sm" onClick={editor.handleBack}>
              <ArrowLeft className="size-4" />
            </Button>
            <div>
              <h1 className="text-2xl font-bold">
                {editor.isEditing ? 'Edit Playlist' : 'New Playlist'}
              </h1>
              <p className="text-muted-foreground">Select wallpapers to add to your playlist</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={editor.handleBack}>
              Cancel
            </Button>
            <Button onClick={() => editor.form.handleSubmit()} className="gap-2">
              <Save className="size-4" />
              {editor.isSaving ? 'Saving...' : 'Save Playlist'}
            </Button>
          </div>
        </div>

        {/* Settings */}
        <PlaylistSettingsBar
          form={editor.form}
          selectedCount={editor.selectedIds.length}
          serverError={editor.serverError}
          onClearServerError={editor.clearServerError}
        />
        <DayNightSettings editor={editor} />

        {/* Selected wallpapers as removable chips */}
        <SelectedChips
          items={selectedChips}
          onRemove={editor.handleRemoveWallpaper}
          onChipClick={handleNavigateToWallpaper}
        />
        <ErrorMessage
          message={navigateError}
          setMessage={setNavigateError}
          className="bg-destructive/10"
        />

        {/* Search + filters + select-all */}
        <div className="flex items-center gap-2">
          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              icon={allFilteredSelected ? XCircle : CheckCheck}
              size="sm"
              pressed={allFilteredSelected}
              onClick={() =>
                allFilteredSelected
                  ? editor.handleDeselectAll(visibleIds())
                  : editor.handleSelectAll(visibleIds())
              }
              title={allFilteredSelected ? 'Deselect All' : 'Select All'}
            />
          </div>
          <LibraryFilterBar
            className="flex-1"
            count={isLoading ? undefined : filteredWallpapers.length}
            tagCounts={tagCounts}
          />
        </div>
      </div>

      {/* Wallpaper grid */}
      <VirtualizedWallpaperGrid
        ref={gridRef}
        wallpapers={filteredWallpapers}
        isLoading={isLoading || (isReadingColors && filteredWallpapers.length === 0)}
        compatibilityMap={compatibilityMap}
        showCompatibilityDot={appSettings?.showCompatibilityDot ?? true}
        density={appSettings?.wallpaperGridDensity}
        isSelected={isSelected}
        onCardClick={editor.handleToggleWallpaper}
        emptyMessage="No wallpapers found"
        emptySubMessage={searchQuery ? 'Try a different search term' : 'Install wallpapers first'}
        renderCardOverlay={renderCardOverlay}
      />
    </div>
  )
}
