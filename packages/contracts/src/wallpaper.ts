import { Schema } from 'effect'
import type { AppSettings } from './app'
import { SCALING_OPTIONS, type ScalingOption } from './display'
import type { KindRenderers, ProviderId, ProviderSnapshot, WallpaperKey } from './provider'

// Single source of truth for wallpaper filter/type options
export const FILTER_TYPE_OPTIONS = [
  { label: 'All', value: 'all' },
  { label: 'Scene', value: 'scene' },
  { label: 'Video', value: 'video' },
  { label: 'Web', value: 'web' },
  { label: 'Application', value: 'application' },
  { label: 'Image', value: 'image' },
] as const
export type WallpaperFilterType = (typeof FILTER_TYPE_OPTIONS)[number]['value']
export type WallpaperType = Exclude<WallpaperFilterType, 'all'>
export type WindowGeometry = { x: number; y: number; width: number; height: number }

// Invalidation events describing a playback state change, not a procedure name
export const PLAYBACK_INVALIDATION_KEYS = [
  'wallpaper.applied',
  'wallpaper.stopped',
  'wallpaper.paused',
  'wallpaper.resumed',
] as const
export type PlaybackInvalidationKey = (typeof PLAYBACK_INVALIDATION_KEYS)[number]
export const isPlaybackInvalidationKey = (key: string): key is PlaybackInvalidationKey =>
  (PLAYBACK_INVALIDATION_KEYS as readonly string[]).includes(key)

export const BACKEND_NOT_INSTALLED_ERROR_MESSAGE =
  'Lovely is not installed or is not available on PATH'
/** What applying an image answers in window mode: images are drawn on screens only. */
export const IMAGE_WINDOW_MODE_MESSAGE = 'Still images cannot be shown in window mode'
export const WALLPAPER_APPLY_FAILED_MESSAGE = 'Wallpaper failed to apply. It may not be compatible.'

export const AGE_RATING_VALUES = ['g', 'pg13', 'r'] as const
export type AgeRating = (typeof AGE_RATING_VALUES)[number]
export const AGE_RATINGS = {
  g: { label: 'G', workshopTag: 'Everyone' },
  pg13: { label: 'PG13', workshopTag: 'Questionable' },
  r: { label: 'R', workshopTag: 'Mature' },
} as const satisfies Record<AgeRating, { label: string; workshopTag: string }>
export const AGE_RATING_OPTIONS = AGE_RATING_VALUES.map((value) => ({
  label: AGE_RATINGS[value].label,
  value,
}))

export const WALLPAPER_TYPE_OPTIONS = FILTER_TYPE_OPTIONS.filter(
  (option): option is (typeof FILTER_TYPE_OPTIONS)[number] & { value: WallpaperType } =>
    option.value !== 'all',
)

/** One wallpaper in the library, as its provider read it from disk. */
export interface Wallpaper {
  /** The provider's own id for it. For Steam, the Workshop folder name. */
  id: string
  /** The provider it came from. With `id`, it makes the wallpaper's key (`wallpaperKey`). */
  provider: ProviderId
  /** What the file is, which decides the renderer. Not the `type` filter shown in the UI. */
  kind: WallpaperKind
  workshopId?: string
  title: string
  author: string
  ageRating?: AgeRating
  type: WallpaperType
  thumbnail: string
  previewUrl?: string
  resolution: { width: number; height: number; label?: string }
  fileSize: number
  dateAdded: number
  tags: string[]
  installed: boolean
  path: string
  /** When it was last applied, in epoch ms; absent if never applied. Drives the "recent" sort. */
  lastAppliedAt?: number
}

/**
 * The library, every provider it could come from, and the renderers to pick from.
 * `providers` and `renderers` are empty while a launch's first backend checks run.
 */
export interface Catalog {
  wallpapers: Wallpaper[]
  providers: ProviderSnapshot[]
  /** Each kind with more than one renderer: whether each works here, and which one draws. */
  renderers: KindRenderers[]
}

// How the Wallpaper Engine renderer starts one wallpaper: its folder, where it draws, and the
// settings it plays with. The renderer builds this at start; a screen item never holds it
export interface ApplyWallpaperOptions {
  backgroundId: string
  screen?: string
  scaling?: ScalingOption
  fps?: number
  volume?: number
  silent?: boolean
  noAutomute?: boolean
  noAudioProcessing?: boolean
  disableMouse?: boolean
  disableParallax?: boolean
  disableParticles?: boolean
  noFullscreenPause?: boolean
  windowed?: WindowGeometry | 'emit-flag'
}

/**
 * The image files the local and git providers list, by extension, lower case
 * (docs/adr/0013-pick-the-image-renderer.md). awww draws them all. swaybg draws
 * WebP only with gdk-pixbuf's WebP loader, and a GIF's first frame; awww plays GIFs.
 */
export const IMAGE_FILE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.webp'] as const

/** What a wallpaper file is. Decides which renderer shows it. */
export const WALLPAPER_KINDS = ['wallpaper-engine', 'image', 'video'] as const
export type WallpaperKind = (typeof WALLPAPER_KINDS)[number]

/** The screen key of the one window that window mode draws in, in place of a real screen. */
export const WINDOW_SCREEN = 'default'

/**
 * What one screen shows. Says what it is, never which renderer, and names its
 * wallpaper by id only: the renderer finds the folder, the settings and the
 * wallpaper's overrides when it starts. When it plays a playlist, the wallpaper
 * is the item the playlist is on.
 */
export type ScreenItem = {
  kind: WallpaperKind
  wallpaperId: WallpaperKey
  /** The id of the playlist the screen plays, if any. */
  playlistId?: string
}

/** How a change to the screens or the library went. */
export interface MutationResult {
  success: boolean
  error?: string
  screens?: string[]
  /** The start failed because the renderer's backend is missing, so the UI can offer to install it. */
  missingBackend?: boolean
}

export type ApplyResult = MutationResult & {
  /** The wallpaper a random apply picked */
  wallpaperTitle?: string
  /** What the picked wallpaper is, so the UI names the right missing backend */
  wallpaperKind?: WallpaperKind
}

/** One screen that is showing something, as the UI lists it. */
export interface ActiveWallpaperEntry {
  screen: string
  /** Which wallpaper it is, as two can share a folder */
  wallpaperId: WallpaperKey
  /** The wallpaper's folder, and the scaling it is shown with */
  wallpaper: Pick<ApplyWallpaperOptions, 'backgroundId' | 'screen' | 'scaling'>
  title: string
  thumbnail: string
  /** The id of the playlist the screen runs, if any */
  playlistId?: string
  /** Whether the screen's backend is frozen */
  paused: boolean
}

/** One backend run's command and output, kept per screen in debug mode. */
export interface DebugInfo {
  command: string
  logs: string[]
}

// Per-wallpaper setting overrides (all optional, falls back to global settings).
// Compatibility is kept apart, as a CompatibilityResult
export interface WallpaperOverrides {
  volume?: number
  audioProcessing?: boolean
  scaling?: ScalingOption
  disableMouse?: boolean
  disableParallax?: boolean
  disableParticles?: boolean
  // Passed to the backend as --set-property name=value (see --list-properties)
  customProperties?: Record<string, string>
}

// Per-wallpaper engine flag overrides: each row falls back to a global app
// setting (globalKey), then to a static default. `control` is the runtime
// discriminant for which UI control to render. Adding a new overridable
// flag is one entry here (plus its WallpaperOverrides field and EngineOverrides).
export const ENGINE_OVERRIDE_FIELDS = [
  {
    control: 'select',
    key: 'scaling',
    globalKey: 'defaultScaling',
    label: 'Scaling',
    options: SCALING_OPTIONS,
    fallback: 'fill',
  },
  {
    control: 'slider',
    key: 'volume',
    globalKey: 'volume',
    label: 'Volume',
    min: 0,
    max: 100,
    suffix: '%',
    fallback: 100,
  },
  {
    control: 'switch',
    key: 'audioProcessing',
    globalKey: 'audioProcessing',
    label: 'Audio reactive effects',
    fallback: true,
  },
  {
    control: 'switch',
    key: 'disableMouse',
    globalKey: 'disableMouse',
    label: 'Disable mouse interaction',
    fallback: false,
  },
  {
    control: 'switch',
    key: 'disableParallax',
    globalKey: 'disableParallax',
    label: 'Disable parallax effect',
    fallback: false,
  },
  {
    control: 'switch',
    key: 'disableParticles',
    globalKey: 'disableParticles',
    label: 'Disable particle effects',
    fallback: false,
  },
] as const
export type EngineOverrideField = (typeof ENGINE_OVERRIDE_FIELDS)[number]

/**
 * What the UI offers for a wallpaper of each kind, from what the renderer that
 * shows it reads. A still image reads only its scaling, so the details panel
 * hides audio, mouse, parallax and particle overrides, project properties and
 * the compatibility check for it.
 */
export interface KindCapabilities {
  /** The engine overrides its renderer reads, as keys of `ENGINE_OVERRIDE_FIELDS`. */
  overrides: readonly EngineOverrideField['key'][]
  /** Has properties of its own to set (`--set-property`). */
  properties: boolean
  /** Can be checked by the compatibility scan. */
  compatibility: boolean
  /** Can open in window mode's one window. */
  windowed: boolean
}

export const KIND_CAPABILITIES: Record<WallpaperKind, KindCapabilities> = {
  'wallpaper-engine': {
    overrides: ENGINE_OVERRIDE_FIELDS.map((field) => field.key),
    properties: true,
    compatibility: true,
    windowed: true,
  },
  image: { overrides: ['scaling'], properties: false, compatibility: false, windowed: false },
  video: { overrides: [], properties: false, compatibility: false, windowed: false },
}

const SCALING_VALUES = SCALING_OPTIONS.map((o) => o.value)

// The user-settable engine flag overrides. Checks the per-wallpaper and
// per-playlist RPC inputs and the playlist editor form.
export const EngineOverrides = Schema.Struct({
  volume: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  audioProcessing: Schema.optional(Schema.Boolean),
  scaling: Schema.optional(Schema.Literals(SCALING_VALUES)),
  disableMouse: Schema.optional(Schema.Boolean),
  disableParallax: Schema.optional(Schema.Boolean),
  disableParticles: Schema.optional(Schema.Boolean),
})

// Apply engine overrides onto a global settings object by mapping each override
// key to its corresponding global setting key (see ENGINE_OVERRIDE_FIELDS).
// Returns the original object untouched when there are no overrides.
export function applyOverridesToSettings(
  settings: AppSettings,
  overrides?: WallpaperOverrides,
): AppSettings {
  if (!overrides) return settings
  const merged = { ...settings }
  for (const field of ENGINE_OVERRIDE_FIELDS) {
    const value = overrides[field.key]
    if (value !== undefined) Object.assign(merged, { [field.globalKey]: value })
  }
  return merged
}

// ── The settings a wallpaper offers (project.json `general.properties`) ─────

/** Settings its user can change. */
export const PROPERTY_CONTROL_TYPES = [
  'bool',
  'slider',
  'combo',
  'color',
  'textinput',
  /** A picture or video of the user's own, in place of one of the scene's. */
  'scenetexture',
  /** What a click in the scene opens. Only the user says what that is. */
  'usershortcut',
  // Web wallpapers only
  'file',
  'directory',
] as const

/** Entries that only lay out the list of settings. */
export const PROPERTY_LAYOUT_TYPES = [
  /** A heading that folds everything up to the next `group` or `groupend` away. */
  'group',
  'groupend',
  'title',
  'text',
  'image',
  'divider',
] as const

/** The colored boxes a text can be in. */
export const PROPERTY_ALERTS = ['success', 'info', 'warning', 'danger'] as const

/** Wallpaper Engine's divider styles, and what each takes besides. */
export const PROPERTY_DIVIDERS = [
  { value: 'fade', label: 'Fade' },
  { value: 'groove', label: 'Groove' },
  { value: 'notch', label: 'Notched diamond' },
  { value: 'dots', label: 'Dots' },
  { value: 'hatch', label: 'Hatch' },
  { value: 'flow', label: 'Scrolling spectrum' },
  { value: 'longhue', label: 'Long spectrum' },
  { value: 'shimmer', label: 'Shimmer', takes: 'color' },
  { value: 'pulse', label: 'Breathing glow', takes: 'color' },
  { value: 'phase', label: 'Phase', takes: 'color' },
  { value: 'harmonicdrift', label: 'Harmonic drift', takes: 'color' },
  { value: 'counter', label: 'Counter', takes: 'color' },
  { value: 'ants', label: 'Marching ants' },
  { value: 'sonar', label: 'Sonar pulse' },
  { value: 'stream', label: 'Ticker stream' },
  { value: 'wave', label: 'Sine wave', takes: 'hue', hue: 0.5516 },
  { value: 'warp', label: 'Hyperspace', takes: 'hue', hue: 0.5667 },
  { value: 'blendshift', label: 'Blend shift', takes: 'hue', hue: 0.5221 },
  { value: 'multiply', label: 'Bands', takes: 'hue', hue: 0.5221 },
  { value: 'clusterslide', label: 'Cluster slide', takes: 'hue', hue: 0.9175 },
  { value: 'ripple', label: 'Ripple', takes: 'hue', hue: 0.4833 },
  { value: 'spread', label: 'Spread', takes: 'hue', hue: 0.21 },
] as const satisfies ReadonlyArray<{
  value: string
  label: string
  takes?: 'color' | 'hue'
  /** The hue it has until another is picked, from 0 to 1. */
  hue?: number
}>
export type PropertyDividerStyle = (typeof PROPERTY_DIVIDERS)[number]['value']

/** What a text, image or divider looks like. */
export interface PropertyLook {
  /** The colored box a text is in; plain without one. */
  alert?: (typeof PROPERTY_ALERTS)[number]
  divider?: PropertyDividerStyle
  /** A divider's color in unit-range RGB, or its hue from 0 to 1, for the styles that take one. */
  color?: string
  hue?: number
  /** An image's absolute path. */
  image?: string
  /** Stretches the image to the width of the list, in place of centering it. */
  fit?: boolean
  /** What a click on the image opens. */
  url?: string
}

/** One entry in a wallpaper's settings: something to change, or part of the layout around it. */
export interface WallpaperProperty extends PropertyLook {
  name: string
  type: (typeof PROPERTY_CONTROL_TYPES)[number] | (typeof PROPERTY_LAYOUT_TYPES)[number]
  /**
   * Its name, or a layout entry's words, in the user's language where the wallpaper has it. It is
   * somebody else's text: it may hold simple Markdown, and its HTML is never rendered.
   */
  text: string
  /** The wallpaper's default, serialized to --set-property string form. */
  value: string
  min?: number
  max?: number
  step?: number
  options?: Array<{ label: string; value: string }>
  /** Shows the entry only while this holds, such as `clock.value == true`. */
  condition?: string
  /** What a `file` or `directory` holds. */
  fileType?: 'image' | 'video'
}

/** What a user's shortcut opens. Its property's value is this as JSON. */
export const UserShortcut = Schema.Struct({
  type: Schema.Literals(['file', 'directory', 'web', 'cmd']),
  /** The path, address or command line. */
  path: Schema.NonEmptyString,
  /** Passed to the program in `path`. */
  arguments: Schema.optionalKey(Schema.String),
  /** A PNG a scene can show for it. */
  icon: Schema.optionalKey(Schema.String),
})
export type UserShortcut = typeof UserShortcut.Type

/** The languages Wallpaper Engine has, by the codes its translations are filed under. */
export const WALLPAPER_LANGUAGES = [
  { value: 'en-us', label: 'English' },
  { value: 'ar-sa', label: 'العربية' },
  { value: 'be-by', label: 'Беларуская' },
  { value: 'bg-bg', label: 'Български' },
  { value: 'cs-cz', label: 'Čeština' },
  { value: 'da-dk', label: 'Dansk' },
  { value: 'de-de', label: 'Deutsch' },
  { value: 'el-gr', label: 'Ελληνικά' },
  { value: 'es-419', label: 'Español (Latinoamérica)' },
  { value: 'es-es', label: 'Español (España)' },
  { value: 'fa-ir', label: 'فارسی' },
  { value: 'fi-fi', label: 'Suomi' },
  { value: 'fil-ph', label: 'Filipino' },
  { value: 'fr-fr', label: 'Français' },
  { value: 'he-il', label: 'עברית' },
  { value: 'hu-hu', label: 'Magyar' },
  { value: 'id-id', label: 'Bahasa Indonesia' },
  { value: 'it-it', label: 'Italiano' },
  { value: 'ja-jp', label: '日本語' },
  { value: 'ko-kr', label: '한국어' },
  { value: 'lt-lt', label: 'Lietuvių' },
  { value: 'ms-my', label: 'Bahasa Melayu' },
  { value: 'nb-no', label: 'Norsk bokmål' },
  { value: 'nl-nl', label: 'Nederlands' },
  { value: 'pl-pl', label: 'Polski' },
  { value: 'pt-br', label: 'Português (Brasil)' },
  { value: 'pt-pt', label: 'Português (Portugal)' },
  { value: 'ro-ro', label: 'Română' },
  { value: 'ru-ru', label: 'Русский' },
  { value: 'sk-sk', label: 'Slovenčina' },
  { value: 'sl-si', label: 'Slovenščina' },
  { value: 'sv-se', label: 'Svenska' },
  { value: 'th-th', label: 'ไทย' },
  { value: 'tr-tr', label: 'Türkçe' },
  { value: 'uk-ua', label: 'Українська' },
  { value: 'vi-vn', label: 'Tiếng Việt' },
  { value: 'zh-chs', label: '简体中文' },
  { value: 'zh-cht', label: '繁體中文' },
] as const
export type WallpaperLanguage = (typeof WALLPAPER_LANGUAGES)[number]['value']
