import { randomInt } from 'node:crypto'
import type { AppSettings } from '../../../shared/contracts/app'
import type { Playlist, PlaylistSettings, Rotation } from '../../../shared/contracts/playlist'
import type { WallpaperKey } from '../../../shared/contracts/provider'
import { applyOverridesToSettings, type ScreenItem } from '../../../shared/contracts/wallpaper'
import { WINDOW_SCREEN } from '../renderers/renderer'
import { buildApplyOptions } from '../../utils/apply-options'
import type { Recovery, RotationState } from './rotation.types'

type RandomIndex = (maxExclusive: number) => number

// ── Time ───────────────────────────────────────────────────────────────────

const MS_PER_MINUTE = 60_000

/** The shortest interval a rotation waits, as the editor allows. */
export const MIN_DELAY_MS = 1_000

/**
 * How long each item shows. `delay` is in minutes whatever `timeunit` says:
 * the editor converts the unit it shows into minutes, and Steam's config stores
 * minutes too. `timeunit` only picks how the editor shows it. A delay that is
 * not a positive number waits the shortest interval.
 */
export const delayMs = ({ delay }: Pick<PlaylistSettings, 'delay' | 'timeunit'>): number =>
  Number.isFinite(delay) && delay > 0
    ? Math.max(MIN_DELAY_MS, Math.round(delay * MS_PER_MINUTE))
    : MIN_DELAY_MS

const RETRY_BASE_MS = 2_000
const RETRY_MAX_MS = 60_000

/** How long to wait before trying the next item after `failures` failed shows in a row. */
export const retryDelayMs = (failures: number): number =>
  Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, failures - 1))

// ── Play order ─────────────────────────────────────────────────────────────

/** Unbiased Fisher–Yates. Pure: returns a new array. */
export const shuffle = <T>(items: readonly T[], randomIndex: RandomIndex = randomInt): T[] => {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = randomIndex(index + 1)
    ;[shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]]
  }
  return shuffled
}

/** `items` without the first `item` in it. */
const withoutOne = <T>(items: readonly T[], item: T): T[] => {
  const index = items.indexOf(item)
  return index === -1 ? [...items] : [...items.slice(0, index), ...items.slice(index + 1)]
}

/**
 * A cycle's play order: the items in order, or shuffled when `order` is random.
 * With `lead`, a shuffled cycle starts on it, so the item showing stays first.
 */
export const playOrder = (
  items: readonly WallpaperKey[],
  order: PlaylistSettings['order'],
  lead?: WallpaperKey,
  randomIndex: RandomIndex = randomInt,
): WallpaperKey[] => {
  if (order !== 'random') return [...items]
  if (lead === undefined || !items.includes(lead)) return shuffle(items, randomIndex)
  return [lead, ...shuffle(withoutOne(items, lead), randomIndex)]
}

/** `position` moved `by` along a cycle of `length`, wrapping at both ends. */
export const stepPosition = (position: number, by: number, length: number): number =>
  length === 0 ? 0 : (((position + by) % length) + length) % length

/**
 * The play order and position one step forward or back. A shuffled cycle is
 * shuffled again when it wraps forward, starting with the item just shown, so
 * the next item is new and previous still steps back to what showed before.
 */
export const step = (
  { sequence, position }: Pick<RotationState, 'sequence' | 'position'>,
  by: 1 | -1,
  order: PlaylistSettings['order'],
  randomIndex: RandomIndex = randomInt,
): Pick<RotationState, 'sequence' | 'position'> => {
  const wraps = by === 1 && position === sequence.length - 1
  if (!wraps || order !== 'random' || sequence.length < 2) {
    return { sequence, position: stepPosition(position, by, sequence.length) }
  }
  return { sequence: playOrder(sequence, order, sequence[position], randomIndex), position: 1 }
}

/**
 * The position `by` along a failure streak: in the cycle as it is, never
 * shuffled again, so a streak of `sequence.length` tries each place once.
 */
export const skip = (
  { sequence, position }: Pick<RotationState, 'sequence' | 'position'>,
  by: 1 | -1,
): Pick<RotationState, 'sequence' | 'position'> => ({
  sequence,
  position: stepPosition(position, by, sequence.length),
})

/**
 * The play order after the playlist was edited, keeping the item shown. When
 * it is still in the playlist, its position is where it now is (the same place
 * when an item repeats). When it was removed, the position is the item that
 * took its place, which the rotation then switches to: `kept` says which.
 */
export const reorder = (
  { sequence, position }: Pick<RotationState, 'sequence' | 'position'>,
  items: readonly WallpaperKey[],
  order: PlaylistSettings['order'],
  randomIndex: RandomIndex = randomInt,
): Pick<RotationState, 'sequence' | 'position'> & { kept: boolean } => {
  const shown = sequence[position]
  if (order === 'random') {
    if (items.includes(shown)) {
      return { sequence: playOrder(items, order, shown, randomIndex), position: 0, kept: true }
    }
    return { sequence: playOrder(items, order, undefined, randomIndex), position: 0, kept: false }
  }
  if (items[position] === shown) return { sequence: [...items], position, kept: true }
  const found = items.indexOf(shown)
  if (found !== -1) return { sequence: [...items], position: found, kept: true }
  return { sequence: [...items], position: Math.min(position, items.length - 1), kept: false }
}

// ── Recovery ───────────────────────────────────────────────────────────────

/** What rotation `state` needs after a restart at `now`, from its saved row alone. */
export const planRecovery = (
  state: Pick<RotationState, 'phase' | 'dueAt'>,
  now: number,
): Recovery => {
  switch (state.phase) {
    case 'applying': {
      // A retry after a failed show keeps its time across a restart
      const remainingMs = (state.dueAt ?? now) - now
      return remainingMs > 0 ? { kind: 'retry-later', remainingMs } : { kind: 'reapply' }
    }
    case 'paused':
      return { kind: 'restore-paused' }
    case 'waiting': {
      const remainingMs = (state.dueAt ?? now) - now
      return remainingMs > 0 ? { kind: 'restore-and-wait', remainingMs } : { kind: 'switch-now' }
    }
  }
  throw new Error('Unknown rotation phase', { cause: state.phase satisfies never })
}

// ── Items ──────────────────────────────────────────────────────────────────

/**
 * What a rotation shows on `screen`: wallpaper `wallpaperId` from `folder`,
 * with the current settings and the playlist's overrides over them. The
 * wallpaper's own overrides still win, in the renderer. A real screen gets no
 * window, even in window mode; the window-mode screen gets the window.
 */
export const rotationItem = (
  screen: string,
  wallpaperId: WallpaperKey,
  folder: string,
  playlist: Pick<Playlist, 'id' | 'settings'>,
  settings: AppSettings,
): ScreenItem => {
  const options = buildApplyOptions(
    applyOverridesToSettings(settings, playlist.settings.overrides),
    {
      backgroundId: folder,
      screen: screen === WINDOW_SCREEN ? undefined : screen,
    },
  )
  return {
    kind: 'wallpaper-engine',
    wallpaperId,
    options: screen === WINDOW_SCREEN ? options : { ...options, windowed: undefined },
    playlistId: playlist.id,
  }
}

/**
 * Whether `shown`, as the supervisor records a screen, already plays `next`:
 * the same wallpaper and playlist with the same options. The supervisor adds
 * the screen to the options it records, so that one is not compared.
 */
export const showsSame = (shown: ScreenItem, next: ScreenItem): boolean => {
  if (shown.wallpaperId !== next.wallpaperId || shown.playlistId !== next.playlistId) return false
  const { screen: _shownScreen, ...shownOptions } = shown.options
  const { screen: _nextScreen, ...nextOptions } = next.options
  const before = new Map<string, unknown>(Object.entries(shownOptions))
  const after = new Map<string, unknown>(Object.entries(nextOptions))
  const keys = new Set([...before.keys(), ...after.keys()])
  return [...keys].every(
    (key) => JSON.stringify(before.get(key)) === JSON.stringify(after.get(key)),
  )
}

/** Rotation `state` as the app shows it. */
export const toRotation = (state: RotationState): Rotation => ({
  screen: state.screen,
  playlistId: state.playlistId,
  wallpaperId: state.sequence[state.position],
  phase: state.phase,
  dueAt: state.dueAt,
  remainingMs: state.remainingMs,
  position: state.position,
  length: state.sequence.length,
})
