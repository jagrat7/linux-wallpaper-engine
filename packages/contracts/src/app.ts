import type { CompatibilityStatus } from './compatibility'
import type { ScalingOption } from './display'
import type { SortBy, SortOrder } from './sort'
import type { ThemeOption } from './theme'
import { DEFAULT_WALLPAPER_GRID_DENSITY, type WallpaperGridDensity } from './grid'
import { DEFAULT_FAVORITE_DISCOVER_SECTION_IDS, type WorkshopSortBy } from './workshop'
import type { AgeRating, PlaybackInvalidationKey, WallpaperFilterType } from './wallpaper'
import type { WallpaperColor } from './color'
import type { ImageRendererId } from './provider'
import type { Place } from './playlist'

/** A query the main process announces has changed, so the renderer reads it again. */
export type InvalidationKey =
  | 'wallpaper.getWallpapers'
  | 'wallpaper.getCompatibilityMap'
  | PlaybackInvalidationKey
  | 'display.list'
  | 'settings.systemTheme'
  | 'app.updateStatus'
  | 'remote.status'
  | 'remote.controls'

export const WALLPAPER_TRANSITION_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade' },
  { value: 'wipe', label: 'Wipe' },
  { value: 'wave', label: 'Wave' },
  { value: 'grow', label: 'Grow' },
] as const
export type WallpaperTransition = (typeof WALLPAPER_TRANSITION_OPTIONS)[number]['value']

export interface AppSettings {
  // Performance settings (backend supported)
  fps: number
  maxRefreshRate: number | null // null means auto-detect
  pauseOnFullscreen: boolean

  // Audio settings (backend supported)
  volume: number
  silent: boolean
  noAutomute: boolean
  audioProcessing: boolean

  // Display settings (backend supported)
  defaultScaling: ScalingOption
  /** How a Wallpaper Engine wallpaper comes on over the last one. */
  wallpaperTransition: WallpaperTransition
  disableMouse: boolean
  disableParallax: boolean
  disableParticles: boolean

  // Paths (backend supported)
  assetsDir: string | null

  /**
   * The renderer that draws still images. Null picks the first of
   * `IMAGE_RENDERER_IDS` that works here. A choice that stops working falls back
   * to one that does; the catalog's `renderers` says which draws and why.
   */
  imageRenderer: ImageRendererId | null

  /**
   * The folders the local provider reads, in place, as absolute paths. Changed
   * through `provider.mutate` (`add-folder`, `remove-folder`), never `settings.update`,
   * and kept by a settings reset.
   */
  localFolders: string[]

  // App settings (not backend, managed by our app)
  theme: ThemeOption
  launchOnLogin: boolean
  enableSystemTray: boolean
  minimizeOnStartup: boolean
  minimizeOnClose: boolean
  restoreLastWallpaper: boolean
  lastWallpaperId: string | null
  lastWallpaperScreen: string | null
  showCompatibilityDot: boolean
  showStatusBar: boolean
  /** Which bars hide until the pointer is at their edge of the window */
  autoHideBars: AutoHideBars
  dynamicBackground: boolean
  wallpaperGridDensity: WallpaperGridDensity
  dismissedScanReminder: boolean
  dismissedUpdateVersion: string | null
  /**
   * Where the user is, for sunrise and sunset: found with their permission or typed in.
   * `timezone` goes by the timezone's city instead; null has not been asked yet, and does too.
   */
  city: Place | 'timezone' | null

  // Debug
  debugMode: boolean
  windowMode: boolean
  windowGeometry: string | null

  // Persisted filter & sort preferences
  filterType: WallpaperFilterType[]
  filterAgeRating: AgeRating[]
  filterTags: string[]
  filterResolution: string[]
  filterColor: WallpaperColor[]
  favoriteDiscoverSectionIds: string[]
  workshopFilterType: WallpaperFilterType[]
  workshopFilterAgeRating: AgeRating[]
  workshopFilterTags: string[]
  workshopFilterResolution: string[]

  filterCompatibility: CompatibilityStatus[]
  sortBy: SortBy
  sortOrder: SortOrder
  workshopSortBy: WorkshopSortBy
}

export const AUTO_HIDE_BARS_OPTIONS = [
  { label: 'None', value: 'none' },
  { label: 'Top', value: 'top' },
  { label: 'Bottom', value: 'bottom' },
  { label: 'Both', value: 'both' },
] as const
export type AutoHideBars = (typeof AUTO_HIDE_BARS_OPTIONS)[number]['value']

export const DEFAULT_SETTINGS: AppSettings = {
  // Performance
  fps: 60,
  maxRefreshRate: null, // Auto-detect from display
  pauseOnFullscreen: true,

  // Audio
  volume: 100,
  silent: false,
  noAutomute: false,
  audioProcessing: true,

  // Display
  defaultScaling: 'fill',
  wallpaperTransition: 'fade',
  disableMouse: false,
  disableParallax: false,
  disableParticles: false,

  // Paths
  assetsDir: null,
  imageRenderer: null,
  localFolders: [],

  // App
  theme: 'system',
  launchOnLogin: false,
  enableSystemTray: false,
  minimizeOnStartup: false,
  minimizeOnClose: false,
  restoreLastWallpaper: true,
  lastWallpaperId: null,
  lastWallpaperScreen: null,
  showCompatibilityDot: true,
  showStatusBar: true,
  autoHideBars: 'none',
  dynamicBackground: true,
  wallpaperGridDensity: DEFAULT_WALLPAPER_GRID_DENSITY,
  dismissedScanReminder: false,
  dismissedUpdateVersion: null,
  city: null,

  // Debug
  debugMode: false,
  windowMode: false,
  windowGeometry: null,

  // Filters & sort
  filterType: [],
  filterAgeRating: ['g'],
  filterTags: [],
  filterResolution: [],
  filterColor: [],
  favoriteDiscoverSectionIds: DEFAULT_FAVORITE_DISCOVER_SECTION_IDS,
  workshopFilterType: [],
  workshopFilterAgeRating: ['g'],
  workshopFilterTags: [],
  workshopFilterResolution: [],
  filterCompatibility: [],
  sortBy: 'name',
  sortOrder: 'asc',
  workshopSortBy: 'trend',
}

// App info
export const APP_NAME = 'Linux Wallpaper Engine'
export const WALLPAPER_ENGINE_APP_ID = 431960
export const GITHUB_REPO = 'jagrat7/linux-wallpaper-engine'

/** Pages `--page <name>` can open, mapped to their hash routes. */
export const APP_PAGE_ROUTES = {
  installed: '/',
  workshop: '/workshop',
  playlists: '/playlists',
  create: '/create',
  displays: '/displays',
  settings: '/settings',
} as const

export type AppPage = keyof typeof APP_PAGE_ROUTES

/** Result of checking GitHub releases for a newer version */
export interface UpdateCheck {
  /** The running app's version, which only main can read */
  currentVersion: string
  hasUpdate: boolean
  latestVersion: string | null
  releaseUrl: string | null
  /** Only the AppImage can download and install updates itself */
  canAutoUpdate: boolean
}

/** Progress of an AppImage downloading its update */
export type UpdateDownloadState = 'idle' | 'downloading' | 'ready' | 'failed'

export interface UpdateDownloadStatus {
  state: UpdateDownloadState
  /** The version being downloaded or ready to install */
  version: string | null
}

/** A package the app ships, with the license it is distributed under */
export interface OpenSourceLicense {
  name: string
  version: string
  /** SPDX expression from the package's package.json, e.g. `MIT` */
  license: string
  /** The package's LICENSE file, when it ships one */
  text: string | null
  url: string | null
}

export const CACHE_TTL = 5 * 60 * 1000 // 5 minutes

export const STEAM_ROOT_PATHS = [
  '~/.local/share/Steam',
  '~/.steam/steam',
  '~/.var/app/com.valvesoftware.Steam/.local/share/Steam',
  '~/.var/app/com.valvesoftware.Steam/.data/Steam',
  '~/.var/app/com.valvesoftware.Steam/.steam/steam',
]
