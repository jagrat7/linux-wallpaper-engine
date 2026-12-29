import { randomInt } from 'node:crypto'
import {
  type Playlist,
  type PlaylistSettings,
  type PlaylistWhen,
  type Rotation,
} from '@wallpaperx/contracts/playlist'
import type { AppSettings } from '@wallpaperx/contracts/app'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Placement, ShowResult } from '@wallpaperx/contracts/supervisor'
import type { SystemTheme } from '@wallpaperx/contracts/theme'
import { WINDOW_SCREEN, type WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import { matchesTheme } from '@wallpaperx/playlist'
import { nextChange } from '@wallpaperx/playlist/day-night'
import { Clock, Effect } from 'effect'
import { sunPlace } from '../../utils/timezone'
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

/** How long the library and the theme may keep changing before playlists follow. */
export const FOLLOW_DEBOUNCE_MS = 300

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

/** Whether `sequence` is a play order of exactly `wallpapers`: the same ones as often, and in order unless random. */
export const isOrderOf = (
  sequence: readonly WallpaperKey[],
  wallpapers: readonly WallpaperKey[],
  order: PlaylistSettings['order'],
): boolean => {
  const [a, b] =
    order === 'random' ? [sequence.toSorted(), wallpapers.toSorted()] : [sequence, wallpapers]
  return a.length === b.length && a.every((id, index) => id === b[index])
}

/** Whether `ids` come in the order they have in `wallpapers`, with or without others between. */
const isInOrder = (ids: readonly WallpaperKey[], wallpapers: readonly WallpaperKey[]): boolean => {
  let at = 0
  for (const id of wallpapers) if (id === ids[at]) at++
  return at === ids.length
}

/**
 * The play order once the playlist plays `wallpapers`, after an edit or a change
 * of the desktop's theme, keeping the item shown while it is still there, at its
 * place (the same one when it repeats). `kept` says whether it is. When it is
 * gone, the position is the first wallpaper that is new, so a new theme starts on
 * its own, or else the one that took the place.
 *
 * A random cycle goes on: what played stays played, so previous still steps back
 * through it, and what is new is shuffled into the rest. A rest in the playlist's
 * own order is shuffled too, as it is when a sequential playlist was made random.
 */
export const reorder = (
  { sequence, position }: Pick<RotationState, 'sequence' | 'position'>,
  wallpapers: readonly WallpaperKey[],
  order: PlaylistSettings['order'],
  randomIndex: RandomIndex = randomInt,
): Pick<RotationState, 'sequence' | 'position'> & { kept: boolean } => {
  const shown = sequence[position]
  if (order !== 'random') {
    const next = [...wallpapers]
    if (next[position] === shown) return { sequence: next, position, kept: true }
    const found = next.indexOf(shown)
    if (found !== -1) return { sequence: next, position: found, kept: true }
    const fresh = next.findIndex((id) => !sequence.includes(id))
    return {
      sequence: next,
      position: fresh === -1 ? Math.min(position, next.length - 1) : fresh,
      kept: false,
    }
  }

  // Each place of the old cycle goes on only while the playlist still holds the wallpaper
  const left = [...wallpapers]
  const take = (id: WallpaperKey): boolean => {
    const index = left.indexOf(id)
    if (index !== -1) left.splice(index, 1)
    return index !== -1
  }
  const kept = take(shown)
  const played = sequence.slice(0, position).filter(take)
  const upcoming = sequence.slice(position + 1).filter(take)
  const fresh = shuffle(left, randomIndex)
  // A repeat of a wallpaper that was there before is less new than one that was not
  const newest = Math.max(
    0,
    fresh.findIndex((id) => !sequence.includes(id)),
  )
  const lead = kept ? [shown] : fresh.splice(newest, 1)
  const shuffled = fresh.length === 0 && !isInOrder(upcoming, wallpapers)
  const rest = shuffled ? upcoming : shuffle([...upcoming, ...fresh], randomIndex)
  const next = [...played, ...lead, ...rest]
  return { sequence: next, position: stepPosition(played.length, 0, next.length), kept }
}

/** A rotation about to show its item from the start of its interval. */
export const APPLYING = {
  phase: 'applying',
  dueAt: null,
  remainingMs: null,
  failures: 0,
} as const

/** `state` about to show its item, or staying paused on it with a full interval left. */
export const startOver = (state: RotationState, settings: PlaylistSettings): RotationState =>
  state.phase === 'paused'
    ? { ...state, ...APPLYING, phase: 'paused', remainingMs: delayMs(settings) }
    : { ...state, ...APPLYING }

// ── Day and night ──────────────────────────────────────────────────────────

type Place = Pick<RotationState, 'sequence' | 'position' | 'half' | 'parked'>
type Plays = Pick<Playlist, 'wallpapers' | 'half' | 'settings'>

/**
 * Where `row` goes from here: one step along the list it is on, or over to the one whose turn it
 * is now. That one goes on with what follows the last it showed, or with what took its place, so
 * a list seen a few hours a day still gets to its end; the first time, it starts from the top.
 */
export const moveOn = (
  { sequence, position, half, parked }: Place,
  { wallpapers, half: turn, settings: { order } }: Plays,
  by: 1 | -1 = 1,
  randomIndex: RandomIndex = randomInt,
): Place => {
  if (turn === half) {
    return { half, parked, ...step({ sequence, position }, by, order, randomIndex) }
  }
  const over = { half: turn, parked: { sequence, position } }
  if (!parked) {
    return { ...over, sequence: playOrder(wallpapers, order, undefined, randomIndex), position: 0 }
  }
  const { kept, ...place } = reorder(parked, wallpapers, order, randomIndex)
  return { ...over, ...(kept ? step(place, 1, order, randomIndex) : place) }
}

/** Whether `playlist` has no items at all, by day or by night. */
export const hasNoItems = ({ items, dayNight }: Playlist): boolean =>
  items.length === 0 && !dayNight?.items.length

/** What `playlist` plays on the list `row` is on, whichever's turn it is. */
export const listOf = (
  { half }: Pick<RotationState, 'half'>,
  playlist: Pick<Playlist, 'wallpapers' | 'half' | 'resting'>,
): readonly WallpaperKey[] => (half === playlist.half ? playlist.wallpapers : playlist.resting)

/** When the lists of `playlist` next change over by the clock after `from`; null when they do not. */
export const nextTurn = (
  { dayNight }: Pick<Playlist, 'dayNight'>,
  from: number,
  city: AppSettings['city'],
): Effect.Effect<number | null> =>
  dayNight && dayNight.source !== 'theme'
    ? Effect.map(sunPlace(dayNight, city), (place) => nextChange(dayNight, place, from))
    : Effect.succeed(null)

/**
 * `state` with `playlist` as it plays at `now`: on the item it shows, with the
 * time left but never more than an interval, or about to show the one that
 * replaces it. When it is the other list's turn it moves over to that, unless it is
 * paused, as then it stays on its item until it is resumed. A playlist no longer split
 * keeps the item shown if it still has it.
 */
export const takeUp = (
  state: RotationState,
  playlist: Pick<Playlist, 'wallpapers' | 'settings' | 'half' | 'resting' | 'dayNight'>,
  now: number,
): RotationState => {
  const { settings, dayNight } = playlist
  const turned = dayNight !== undefined && state.half !== playlist.half
  if (turned && state.phase !== 'paused') {
    return startOver({ ...state, ...moveOn(state, playlist) }, settings)
  }
  const list = turned ? playlist.resting : playlist.wallpapers
  if (list.length === 0) return state
  const { sequence, position, kept } = reorder(state, list, settings.order)
  const placed = {
    ...state,
    sequence,
    position,
    ...(!dayNight && { half: playlist.half, parked: null }),
  }
  if (!kept || state.phase === 'applying') return startOver(placed, settings)
  const delay = delayMs(settings)
  return {
    ...placed,
    dueAt: state.dueAt === null ? null : Math.min(state.dueAt, now + delay),
    remainingMs: state.remainingMs === null ? null : Math.min(state.remainingMs, delay),
  }
}

// ── Triggers ───────────────────────────────────────────────────────────────

/** How closely a trigger names a theme: by its name, by light or dark, or as any theme. */
const closeness = ({ themes, scheme }: PlaylistWhen): number => (themes ? 2 : scheme ? 1 : 0)

/**
 * The playlists a switch to `theme` can start, the one to start first: the ones
 * whose trigger matches, by how closely it names the theme, then the last edited.
 */
export const triggeredBy = (
  theme: Pick<SystemTheme, 'scheme' | 'name'>,
  playlists: readonly Playlist[],
): Playlist[] =>
  playlists
    .flatMap((playlist) => {
      const { startWhen, updatedAt = 0 } = playlist
      if (!startWhen || !matchesTheme(startWhen, theme)) return []
      return { playlist, closeness: closeness(startWhen), updatedAt }
    })
    .toSorted((a, b) => b.closeness - a.closeness || b.updatedAt - a.updatedAt)
    .map(({ playlist }) => playlist)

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

/** Whether a wallpaper of `kind` can go on `screen`: no renderer draws an image in the window. */
export const canShow = (kind: WallpaperKind, screen: string | null): boolean =>
  kind !== 'image' || screen !== WINDOW_SCREEN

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
  const keeps =
    state.phase === 'waiting' &&
    shown?.playlistId === state.playlistId &&
    !state.sequence.includes(shown.wallpaperId) &&
    state.parked?.sequence.includes(shown.wallpaperId)
  return {
    screen: state.screen,
    playlistId: state.playlistId,
    paused: state.phase === 'paused',
    ...(keeps
      ? { wallpaperId: shown.wallpaperId, half: state.half === 'day' ? 'night' : 'day' }
      : { wallpaperId: state.sequence[state.position], half: state.half }),
  }
}
