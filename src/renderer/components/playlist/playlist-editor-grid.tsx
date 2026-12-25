import { ArrowLeft, Save, Check, CheckCheck, Palette, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { SearchInput } from '@/components/wallpaper/search'
import { FiltersDropdown } from '../wallpaper/filters-dropdown'
import { SortDropdown } from '../wallpaper/sort-dropdown'
import {
  VirtualizedWallpaperGrid,
  type VirtualizedWallpaperGridHandle,
} from '../wallpaper/virtualized-wallpaper-grid'
import { PlaylistSettingsBar } from './playlist-settings-bar'
import { SelectedChips, type SelectedChip } from './selected-chips'
import type { Playlist } from '@wallpaperx/contracts/playlist'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  isOfTheme,
  parseWallpaperKey,
  wallpaperKey,
} from '@wallpaperx/contracts/utils/wallpaper-key'
import { useWallpapers, filterAndSortWallpapers } from '@/hooks/use-wallpapers'
import { useWallpaperSearch } from '@/contexts/wallpaper-search-context'
import { itemRef, usePlaylistEditor } from '@/hooks/use-playlist-editor'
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
  } = useWallpaperSearch()
  const [navigateError, setNavigateError] = useState<string | null>(null)
  const gridRef = useRef<VirtualizedWallpaperGridHandle>(null)
  const {
    wallpapers: transformedWallpapers,
    theme,
    isLoading,
    compatibilityMap,
    appSettings,
  } = useWallpapers()

  const editor = usePlaylistEditor(editPlaylist)

  // Apply search-context filters and sorting
  const filteredWallpapers = useMemo(
    () =>
      filterAndSortWallpapers(transformedWallpapers, {
        theme,
        searchQuery,
        filterType,
        filterAgeRating,
        filterTags,
        filterResolution,
        filterCompatibility,
        sortBy,
        sortOrder,
        compatibilityMap,
      }),
    [
      transformedWallpapers,
      theme,
      searchQuery,
      filterType,
      filterAgeRating,
      filterTags,
      filterResolution,
      sortBy,
      sortOrder,
      filterCompatibility,
      compatibilityMap,
    ],
  )

  const isSelected = useCallback(
    (wallpaper: Wallpaper) =>
      editor.selectedSet.has(wallpaperKey(wallpaper.provider, wallpaper.id)),
    [editor.selectedSet],
  )

  // How many wallpapers the current theme comes with
  const themeCount = useMemo(
    () => transformedWallpapers.filter((wallpaper) => isOfTheme(wallpaper, theme)).length,
    [transformedWallpapers, theme],
  )

  // The playlist's items in order, as chips. A wallpaper not installed is named by its id
  const selectedChips = useMemo(() => {
    const byId = new Map(transformedWallpapers.map((w) => [wallpaperKey(w.provider, w.id), w]))
    const chips = new Map<string, SelectedChip>()
    for (const item of editor.items) {
      const ref = itemRef(item)
      if (chips.has(ref)) continue
      const wallpaper = ref === 'theme' ? undefined : byId.get(ref)
      chips.set(ref, {
        ref,
        title:
          ref === 'theme'
            ? 'Desktop theme'
            : (wallpaper?.title ?? parseWallpaperKey(ref)?.id ?? ref),
        missing:
          ref === 'theme'
            ? themeCount === 0 && (theme ? `None in ${theme}` : 'No themes found')
            : !wallpaper && 'Not installed',
        ...(ref === 'theme' && { note: `${theme} · ${themeCount}` }),
        when: item.when,
      })
    }
    return [...chips.values()]
  }, [transformedWallpapers, editor.items, theme, themeCount])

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
        <div className="bg-primary ring-primary-foreground/30 animate-in zoom-in-50 fade-in absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full shadow-md ring-2 shadow-black/30 duration-150 ease-out motion-reduce:animate-none">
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
          selectedCount={
            editor.selectedSet.has('theme')
              ? editor.items.length - 1 + themeCount
              : editor.items.length
          }
          serverError={editor.serverError}
          onClearServerError={editor.clearServerError}
        />

        {/* The playlist's items as removable chips */}
        <SelectedChips
          items={selectedChips}
          theme={theme}
          onRemove={(ref) => editor.removeItems([ref])}
          onWhenChange={editor.setWhen}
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
                  ? editor.removeItems(visibleIds())
                  : editor.addWallpapers(visibleIds())
              }
              title={allFilteredSelected ? 'Deselect All' : 'Select All'}
            />
          </div>
          <SearchInput className="max-w-md flex-1" />
          <div className="flex items-center gap-1.5">
            <div className="ring-foreground/10 hover:ring-foreground/30 rounded-lg ring-1">
              <FiltersDropdown />
            </div>
            <div className="ring-foreground/10 hover:ring-foreground/30 rounded-lg ring-1">
              <SortDropdown />
            </div>
          </div>
          {!editor.selectedSet.has('theme') && (
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              title="Plays the wallpapers of whichever theme your desktop has, and follows it when you switch"
              onClick={editor.addTheme}
            >
              <Palette />
              Add desktop theme
            </Button>
          )}
        </div>
      </div>

      {/* Wallpaper grid */}
      <VirtualizedWallpaperGrid
        ref={gridRef}
        wallpapers={filteredWallpapers}
        isLoading={isLoading}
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
