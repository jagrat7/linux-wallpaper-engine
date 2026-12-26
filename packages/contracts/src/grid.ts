/** The narrowest a tile gets, in px, for each size the user picks. */
export const WALLPAPER_GRID_MIN_CARD_WIDTH = {
  compact: 125,
  medium: 160,
  large: 260,
} as const

export type WallpaperGridDensity = keyof typeof WALLPAPER_GRID_MIN_CARD_WIDTH

export const WALLPAPER_GRID_DENSITY_OPTIONS: ReadonlyArray<{
  label: string
  value: WallpaperGridDensity
}> = [
  { label: 'Compact', value: 'compact' },
  { label: 'Medium', value: 'medium' },
  { label: 'Large', value: 'large' },
]

export const DEFAULT_WALLPAPER_GRID_DENSITY: WallpaperGridDensity = 'medium'

/** The most tiles in a row for each size, so that they grow again on a wide window. */
export const MAX_WALLPAPER_GRID_COLUMNS: Record<WallpaperGridDensity, number> = {
  compact: 14,
  medium: 10,
  large: 6,
}

/** The space between tiles, in both directions, in px. */
export const WALLPAPER_GRID_GAP = 4

/** Rows of placeholders while a grid loads. */
export const WALLPAPER_GRID_SKELETON_ROWS = 6

export const DISCOVER_SECTION_BATCH_SIZE = 4
export const SKELETON_SECTION_COUNT = 2
/** Full rows of tiles in a section of Browse's home view. */
export const DISCOVER_SECTION_ROWS = 2
