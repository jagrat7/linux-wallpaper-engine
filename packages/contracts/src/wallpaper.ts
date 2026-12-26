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
  'linux-wallpaperengine is not installed or is not available on PATH'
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
}

export const KIND_CAPABILITIES: Record<WallpaperKind, KindCapabilities> = {
  'wallpaper-engine': {
    overrides: ENGINE_OVERRIDE_FIELDS.map((field) => field.key),
    properties: true,
    compatibility: true,
  },
  image: { overrides: ['scaling'], properties: false, compatibility: false },
  video: { overrides: [], properties: false, compatibility: false },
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

// Property types from project.json `general.properties` that get a UI control.
// Other types (text headings, groups, scenetexture, file) are display-only or unsupported.
export const PROPERTY_CONTROL_TYPES = ['bool', 'slider', 'combo', 'color', 'textinput'] as const

// A customizable property exposed by a wallpaper's project.json.
// `value` is the wallpaper's default, serialized to --set-property string form.
export interface WallpaperProperty {
  name: string
  type: (typeof PROPERTY_CONTROL_TYPES)[number]
  text: string
  value: string
  min?: number
  max?: number
  step?: number
  options?: Array<{ label: string; value: string }>
}
