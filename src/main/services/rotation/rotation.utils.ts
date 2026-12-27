import { randomInt } from 'node:crypto'
import type {
  DayNight,
  GeoPoint,
  Playlist,
  PlaylistHalf,
  PlaylistSettings,
  Rotation,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Placement, ShowResult } from '@wallpaperx/contracts/supervisor'
import { Clock, Effect } from 'effect'
import { timezonePlace } from '../../utils/timezone'
import type {
  Outcome,
  Recovery,
  Resolved,
  RotationCommand,
  RotationResult,
  RotationState,
} from './rotation.types'

type RandomIndex = (maxExclusive: number) => number

// ── Time ───────────────────────────────────────────────────────────────────

const MS_PER_MINUTE = 60_000
export const DAY_MS = 24 * 60 * MS_PER_MINUTE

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

/** Sleeps until `dueAt` on the clock, or not at all when it has passed or is not set. */
export const sleepUntil = (dueAt: number | null): Effect.Effect<void> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.sleep(Math.max(0, (dueAt ?? now) - now)))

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

// ── Day and night ──────────────────────────────────────────────────────────

/** The items `playlist` plays by `half`; all of them, whichever it is, when it is not split. */
export const listOf = (
  { items, dayNight }: Pick<Playlist, 'items' | 'dayNight'>,
  half: PlaylistHalf,
): readonly WallpaperKey[] => (half === 'night' && dayNight ? dayNight.items : items)

/** Whether `playlist` has two lists that can take turns. One with an empty list plays the other all day. */
export const hasTwoLists = ({ items, dayNight }: Pick<Playlist, 'items' | 'dayNight'>): boolean =>
  items.length > 0 && (dayNight?.items.length ?? 0) > 0

/** Whether `playlist` has nothing to play, day or night. */
export const isEmpty = ({ items, dayNight }: Pick<Playlist, 'items' | 'dayNight'>): boolean =>
  items.length === 0 && !dayNight?.items.length

/** Where the sun is followed for `dayNight`; null when nothing needs it, or no place is known. */
export const placeOf = ({
  source,
  location,
}: Pick<DayNight, 'source' | 'location'>): Effect.Effect<GeoPoint | null> =>
  source === 'sun' && !location ? Effect.promise(timezonePlace) : Effect.succeed(location ?? null)

type Place = Pick<RotationState, 'sequence' | 'position' | 'half' | 'parked'>

/**
 * Where `row` goes from here while `playlist` plays its list for `half`: one step along the list
 * it is on, or over to the other one. That one goes on with the item after the last it showed, so
 * a list seen a few hours a day still gets to its end; the first time, it starts from the top.
 */
export const moveOn = (
  { sequence, position, half: from, parked }: Place,
  playlist: Playlist,
  half: PlaylistHalf,
  by: 1 | -1 = 1,
  randomIndex: RandomIndex = randomInt,
): Place => {
  const { order } = playlist.settings
  if (half === from) {
    return { half, parked, ...step({ sequence, position }, by, order, randomIndex) }
  }
  return {
    half,
    parked: { sequence, position },
    ...(parked
      ? step(parked, 1, order, randomIndex)
      : {
          sequence: playOrder(listOf(playlist, half), order, undefined, randomIndex),
          position: 0,
        }),
  }
}

/**
 * Where a list that is not playing waits after an edit. When the item it showed last was removed,
 * that is just before the one that took its place, so none is passed over when its turn comes.
 */
const park = (
  place: Pick<RotationState, 'sequence' | 'position'>,
  items: readonly WallpaperKey[],
  order: PlaylistSettings['order'],
  randomIndex: RandomIndex,
): Pick<RotationState, 'sequence' | 'position'> => {
  const { sequence, position, kept } = reorder(place, items, order, randomIndex)
  return { sequence, position: kept ? position : Math.max(-1, position - 1) }
}

/**
 * `reorder` for a playlist that can be split: both lists keep their place. When the edit changed
 * which list plays, `row` moves over to it, unless it `stays`, as a paused screen does. A list the
 * edit took away or emptied is left for the other at once.
 */
export const replan = (
  row: Place,
  playlist: Playlist,
  half: PlaylistHalf,
  stays: boolean,
  randomIndex: RandomIndex = randomInt,
): Place & { kept: boolean } => {
  const { order } = playlist.settings
  const own = row.half === 'night' ? (playlist.dayNight?.items ?? []) : playlist.items
  if (own.length === 0) {
    return { ...reorder(row, listOf(playlist, half), order, randomIndex), half, parked: null }
  }
  const other = listOf(playlist, row.half === 'day' ? 'night' : 'day')
  const parked =
    row.parked && hasTwoLists(playlist) ? park(row.parked, other, order, randomIndex) : null
  if (half === row.half || stays) {
    return { ...reorder(row, own, order, randomIndex), half: row.half, parked }
  }
  const from = { ...park(row, own, order, randomIndex), half: row.half, parked }
  return { ...moveOn(from, playlist, half, 1, randomIndex), kept: false }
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

// ── Showing ────────────────────────────────────────────────────────────────

/** Where `resolved` goes: its own screen alone, so a switch on one restarts no other. */
export const placementOf = ({ state, item }: Resolved): Placement => ({
  screens: [state.screen],
  item,
  paused: state.phase === 'paused',
})

/** A result nothing has gone into yet. */
export const emptyResult = (): RotationResult => ({ changed: [], failed: [] })

/** The answer to `command` when its rows could not be written. */
export const unsaved = (command: RotationCommand): RotationResult => ({
  changed: [],
  failed: (('screens' in command && command.screens) || []).map((screen) => ({
    screen,
    reason: 'failed',
    message: 'The playlist could not be saved',
  })),
})

/** How a `show` went for `screen`. */
export const outcomeOf = (shown: ShowResult, screen: string): Outcome => {
  const failure = shown.failed.find((failed) => failed.screens.includes(screen))
  if (!failure) return shown.shown.includes(screen) ? 'shown' : { reason: 'failed' }
  const { reason, message } = failure
  return {
    reason: reason === 'missing-backend' || reason === 'unusable-backend' ? reason : 'failed',
    ...(message && { message }),
  }
}

/**
 * Rotation `state` as the app shows it. While nothing of its list can be shown the screen keeps
 * `shown`, an item of the other list, which is what it names then.
 */
export const toRotation = (state: RotationState, shown?: Placement['item']): Rotation => {
  const wallpaperId = state.sequence[state.position]
  const other =
    state.phase === 'waiting' &&
    shown?.playlistId === state.playlistId &&
    !state.sequence.includes(shown.wallpaperId)
  return {
    screen: state.screen,
    playlistId: state.playlistId,
    paused: state.phase === 'paused',
    ...(other
      ? { wallpaperId: shown.wallpaperId, half: state.half === 'day' ? 'night' : 'day' }
      : { wallpaperId, half: state.half }),
  }
}
