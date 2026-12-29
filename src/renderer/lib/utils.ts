import { clsx, type ClassValue } from 'clsx'
import { Predicate } from 'effect'
import { twMerge } from 'tailwind-merge'
import { plainPropertyText } from './property-text'
import { BASE_FPS_OPTIONS } from '@wallpaperx/contracts/display'
import {
  DEFAULT_WALLPAPER_GRID_DENSITY,
  WALLPAPER_GRID_GAP,
  MAX_WALLPAPER_GRID_COLUMNS,
  WALLPAPER_GRID_MIN_CARD_WIDTH,
  type WallpaperGridDensity,
} from '@wallpaperx/contracts/grid'
import {
  DEFAULT_PLAYLIST_SETTINGS,
  type PlaylistSettings,
  type PlaylistTimeUnit,
} from '@wallpaperx/contracts/playlist'
import type { ProviderId, WallpaperKey } from '@wallpaperx/contracts/provider'
import type { RemoteItem } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** The option value equal to `value`, typed as the options' value type; undefined when none matches. */
export function findOptionValue<V extends string>(
  options: ReadonlyArray<{ readonly value: V }>,
  value: string,
): V | undefined {
  return options.find((option) => option.value === value)?.value
}
// Format bytes to human-readable file size
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

/**
 * Generate FPS options based on the maximum refresh rate
 * @param maxRefreshRate - Maximum refresh rate from displays
 * @param currentFps - Current FPS value to ensure it's included in options
 * @returns Array of FPS options that don't exceed the max refresh rate, with max as final option
 */
export function getFpsOptions(maxRefreshRate: number, currentFps?: number): number[] {
  const filtered = BASE_FPS_OPTIONS.filter((fps) => fps <= maxRefreshRate)
  const options: Set<number> = new Set(filtered)

  // Add the max refresh rate if it's not already included
  if (maxRefreshRate > 0) {
    options.add(maxRefreshRate)
  }

  // Ensure current FPS is always included (important for maintaining selection)
  if (currentFps && currentFps > 0) {
    options.add(currentFps)
  }

  return Array.from(options).toSorted((a, b) => a - b)
}

// ── Playlist delay conversion ──────────────────────────────────────────

const MS_PER_SECOND = 1_000
const MS_PER_MINUTE = 60 * MS_PER_SECOND
const MS_PER_HOUR = 60 * MS_PER_MINUTE

const UNIT_TO_MS: Record<PlaylistTimeUnit, number> = {
  seconds: MS_PER_SECOND,
  minutes: MS_PER_MINUTE,
  hours: MS_PER_HOUR,
}

/** Convert a UI delay value + unit into engine-compatible minutes */
export function delayToMinutes(value: number, unit: PlaylistTimeUnit): number {
  const ms = value * UNIT_TO_MS[unit]
  return Math.max(ms / MS_PER_MINUTE, 1 / 60)
}

/** Convert engine minutes into the largest UI unit that shows them as a whole number */
export function minutesToDelay(minutes: number): { value: number; unit: PlaylistTimeUnit } {
  const seconds = Math.max(1, Math.round(minutes * 60))
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: 'hours' }
  if (seconds % 60 === 0) return { value: seconds / 60, unit: 'minutes' }
  return { value: seconds, unit: 'seconds' }
}

/** `items` as they are, repeats included, with each of `added` not among them yet after them. */
export function appendMissing<T>(items: readonly T[], added: readonly T[]): T[] {
  const present = new Set(items)
  return [...items, ...new Set(added.filter((item) => !present.has(item)))]
}

/** `wallpapers` by the key a playlist's items name them with. */
export const wallpapersByKey = (wallpapers: readonly Wallpaper[]): Map<WallpaperKey, Wallpaper> =>
  new Map(
    wallpapers.map((wallpaper) => [wallpaperKey(wallpaper.provider, wallpaper.id), wallpaper]),
  )

/** At most `max` of `items`, in order and spread over all of them. */
export function pickEvenly<T>(items: readonly T[], max: number): T[] {
  return items.filter(
    (_, index) =>
      items.length <= max ||
      Math.ceil((index * max) / items.length) < Math.ceil(((index + 1) * max) / items.length),
  )
}

/**
 * The settings a playlist saves from the editor: what the editor shows from
 * `changes`, and the rest as the playlist had them, or the defaults for a new one.
 * An interval left as the editor showed it stays exact, since the editor rounds it,
 * unless it is one that can't be saved: Steam's file may hold 0.
 */
export function editedPlaylistSettings(
  settings: PlaylistSettings | undefined,
  changes: Pick<PlaylistSettings, 'delay' | 'order' | 'overrides'>,
): PlaylistSettings {
  const edited = { ...DEFAULT_PLAYLIST_SETTINGS, ...settings, ...changes }
  if (!settings) return edited
  const shown = minutesToDelay(settings.delay)
  const untouched = delayToMinutes(shown.value, shown.unit) === changes.delay
  return untouched && settings.delay > 0 ? { ...edited, delay: settings.delay } : edited
}

export function toWallpaper(item: RemoteItem, provider: ProviderId = 'steam'): Wallpaper {
  return {
    id: item.id,
    provider,
    kind: item.kind,
    ...(provider === 'steam' && { workshopId: item.id }),
    title: item.title,
    author: item.author,
    ageRating: item.ageRating,
    type: item.type,
    thumbnail: item.previewUrl ?? '',
    previewUrl: item.previewUrl,
    resolution: item.resolution,
    fileSize: 0,
    dateAdded: 0,
    tags: item.tags,
    installed: false,
    path: '',
  }
}

// ── Wallpaper property helpers ─────────────────────────────────────────

// Labels arrive as HTML fragments (`<strong>Label:</strong>`), localization
// keys, or author shorthand like "rain on/off" — normalize to clean
// title-cased text.
export function cleanLabel(text: string, fallback: string): string {
  const cleaned = plainPropertyText(text).replace(/\s*\n\s*/g, ' ')
  const base = !cleaned || cleaned.startsWith('ui_') ? fallback : cleaned
  return (
    base
      .replace(/\s*\bon\s*\/\s*off\b/gi, '')
      .replace(/[\s:]+$/, '')
      .replace(/(^|\s)([a-z])/g, (_, space: string, letter: string) => space + letter.toUpperCase())
      .trim() || fallback
  )
}

const channel = (v: number) =>
  Math.round(Math.min(Math.max(v, 0), 255))
    .toString(16)
    .padStart(2, '0')

/** Convert 0-255 rgb channels into a `#rrggbb` hex string. */
export function rgbToHex(r: number, g: number, b: number): string {
  return `#${channel(r)}${channel(g)}${channel(b)}`
}

// Color properties use space-separated float triplets in 0-1 range ("0.14 0.23 0.4").
export function propertyColorToHex(value: string): string {
  const [r, g, b] = value.split(/[\s,]+/).map(Number)
  return rgbToHex((r || 0) * 255, (g || 0) * 255, (b || 0) * 255)
}

export function hexToPropertyColor(hex: string): string {
  // 5 decimals matches the precision wallpapers ship in project.json and
  // round-trips through propertyColorToHex back to the same hex value.
  return [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((f) => String(Number(f.toFixed(5))))
    .join(' ')
}

/** Walk up the DOM to the nearest scrollable ancestor (the app-shell <main>). */
export function findScrollParent(node: HTMLElement | null): HTMLElement | null {
  let el = node?.parentElement ?? null
  while (el) {
    const { overflowY } = getComputedStyle(el)
    if (overflowY === 'auto' || overflowY === 'scroll') return el
    el = el.parentElement
  }
  return null
}

/** A grid of wallpaper tiles, with the gap every one of them has. */
export const wallpaperGridStyle = (columns: number) => ({
  display: 'grid',
  gap: WALLPAPER_GRID_GAP,
  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
})

export function columnsForWidth(
  width: number,
  density: WallpaperGridDensity = DEFAULT_WALLPAPER_GRID_DENSITY,
): number {
  const minCardWidth = WALLPAPER_GRID_MIN_CARD_WIDTH[density]
  return Math.min(
    MAX_WALLPAPER_GRID_COLUMNS[density],
    Math.max(1, Math.floor((width + WALLPAPER_GRID_GAP) / (minCardWidth + WALLPAPER_GRID_GAP))),
  )
}

/**
 * `next`, keeping every part of `previous` that is deeply equal to it, as React Query's
 * structural sharing does: an unchanged refetch returns `previous` itself, and a changed one
 * keeps the objects and arrays that did not change, so memoized readers skip them.
 */
export function replaceEqualDeep<T>(previous: unknown, next: T): T {
  if (previous === next) return next
  if (Array.isArray(previous) && Array.isArray(next)) {
    const items: unknown[] = next.map((item, index) => replaceEqualDeep(previous[index], item))
    const unchanged =
      items.length === previous.length && items.every((item, index) => item === previous[index])
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return (unchanged ? previous : items) as T
  }
  if (!isPlainObject(previous) || !isPlainObject(next)) return next
  const entries = Object.entries(next).map(
    ([key, value]) => [key, replaceEqualDeep(previous[key], value)] as const,
  )
  const unchanged =
    Object.keys(previous).length === entries.length &&
    entries.every(([key, value]) => key in previous && value === previous[key])
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return (unchanged ? previous : Object.fromEntries(entries)) as T
}

const isPlainObject = (value: unknown): value is Record<PropertyKey, unknown> => {
  if (!Predicate.isObject(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
