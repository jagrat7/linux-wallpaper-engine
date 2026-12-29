import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  AUTO_HIDE_BARS_OPTIONS,
  WALLPAPER_TRANSITION_OPTIONS,
  type AppSettings,
} from '@wallpaperx/contracts/app'
import { THEME_OPTIONS, type SystemTheme } from '@wallpaperx/contracts/theme'
import { SCALING_OPTIONS } from '@wallpaperx/contracts/display'
import { AGE_RATING_OPTIONS, FILTER_TYPE_OPTIONS } from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_COLORS } from '@wallpaperx/contracts/color'
import { COMPATIBILITY_OPTIONS } from '@wallpaperx/contracts/compatibility'
import { SORT_OPTIONS, SORT_ORDER_OPTIONS } from '@wallpaperx/contracts/sort'
import { WORKSHOP_SORT_OPTIONS } from '@wallpaperx/contracts/workshop'
import { WALLPAPER_GRID_DENSITY_OPTIONS } from '@wallpaperx/contracts/grid'
import { Place } from '@wallpaperx/contracts/playlist'
import { IMAGE_RENDERER_IDS } from '@wallpaperx/contracts/provider'
import { contract } from './schema'

const values = <V extends string>(options: readonly { value: V }[]) =>
  Schema.Literals(options.map((o) => o.value))

const CustomColor = Schema.TemplateLiteral(['#', Schema.String])

const optional = Schema.optional
// A key left out keeps the setting and null clears it; undefined is neither, so it is refused
const clearable = <S extends Schema.Top>(value: S) => Schema.optionalKey(Schema.NullOr(value))
const list = <S extends Schema.Top>(item: S) => Schema.mutable(Schema.Array(item))
const FilterTypes = list(values(FILTER_TYPE_OPTIONS))
const AgeRatings = list(values(AGE_RATING_OPTIONS))
const Strings = list(Schema.String)

const WindowGeometry = Schema.Trim.check(
  Schema.isPattern(/^[1-9]\d*x[1-9]\d*$/, {
    message: 'Use widthxheight, for example 800x600',
  }),
)

/** The settings a caller may change; anything else is dropped. */
export const SettingsUpdate = Schema.Struct({
  // Performance
  fps: optional(Schema.Number),
  pauseOnFullscreen: optional(Schema.Boolean),

  // Audio
  volume: optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  silent: optional(Schema.Boolean),
  noAutomute: optional(Schema.Boolean),
  audioProcessing: optional(Schema.Boolean),

  // Display
  defaultScaling: optional(values(SCALING_OPTIONS)),
  wallpaperTransition: optional(values(WALLPAPER_TRANSITION_OPTIONS)),
  disableMouse: optional(Schema.Boolean),
  disableParallax: optional(Schema.Boolean),
  disableParticles: optional(Schema.Boolean),

  // Paths
  assetsDir: clearable(Schema.String),

  // Renderers: null picks the first that works; getWallpapers' renderers says which draws
  imageRenderer: clearable(Schema.Literals(IMAGE_RENDERER_IDS)),

  // App
  theme: optional(values(THEME_OPTIONS)),
  launchOnLogin: optional(Schema.Boolean),
  enableSystemTray: optional(Schema.Boolean),
  minimizeOnStartup: optional(Schema.Boolean),
  minimizeOnClose: optional(Schema.Boolean),
  restoreLastWallpaper: optional(Schema.Boolean),
  lastWallpaperId: clearable(Schema.String),
  lastWallpaperScreen: clearable(Schema.String),
  showCompatibilityDot: optional(Schema.Boolean),
  showStatusBar: optional(Schema.Boolean),
  autoHideBars: optional(values(AUTO_HIDE_BARS_OPTIONS)),
  dynamicBackground: optional(Schema.Boolean),
  wallpaperGridDensity: optional(values(WALLPAPER_GRID_DENSITY_OPTIONS)),
  dismissedScanReminder: optional(Schema.Boolean),
  dismissedUpdateVersion: clearable(Schema.String),
  city: clearable(Schema.Union([Place, Schema.Literal('timezone')])),

  // Debug
  debugMode: optional(Schema.Boolean),
  windowMode: optional(Schema.Boolean),
  windowGeometry: clearable(WindowGeometry),

  // Persisted filter & sort preferences
  filterType: optional(FilterTypes),
  filterAgeRating: optional(AgeRatings),
  filterTags: optional(Strings),
  filterResolution: optional(Strings),
  filterColor: optional(list(Schema.Union([values(WALLPAPER_COLORS), CustomColor]))),
  favoriteDiscoverSectionIds: optional(Strings),
  workshopFilterType: optional(FilterTypes),
  workshopFilterAgeRating: optional(AgeRatings),
  workshopFilterTags: optional(Strings),
  workshopFilterResolution: optional(Strings),
  filterCompatibility: optional(list(values(COMPATIBILITY_OPTIONS))),
  sortBy: optional(values(SORT_OPTIONS)),
  sortOrder: optional(values(SORT_ORDER_OPTIONS)),
  workshopSortBy: optional(values(WORKSHOP_SORT_OPTIONS)),
})

export const SettingsRpcs = RpcGroup.make(
  Rpc.make('settings.systemTheme', { success: contract<SystemTheme>() }),
  Rpc.make('settings.get', { success: contract<AppSettings>() }),
  // Partial update; reapplies running wallpapers when a backend setting changed
  Rpc.make('settings.update', { payload: SettingsUpdate, success: contract<AppSettings>() }),
  Rpc.make('settings.reset', { success: contract<AppSettings>() }),
  Rpc.make('settings.defaults', { success: contract<AppSettings>() }),
)
