import { describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_DAY_NIGHT,
  DEFAULT_PLAYLIST_SETTINGS,
  PLAYLIST_TIME_UNIT_VALUES,
  type PlaylistSettings,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  MIN_DELAY_MS,
  delayMs,
  hasTwoLists,
  moveOn,
  planRecovery,
  playOrder,
  reorder,
  replan,
  retryDelayMs,
  skip,
  step,
  stepPosition,
} from './rotation.utils'

const keys = (...ids: string[]) => ids.map((id) => `steam:${id}` as WallpaperKey)
const first = () => 0

describe('delayMs', () => {
  // The editor saves minutes in `delay` whatever unit it shows; Steam's config does too
  it.each(PLAYLIST_TIME_UNIT_VALUES)('reads delay as minutes when the unit is %s', (timeunit) => {
    expect(delayMs({ delay: 1, timeunit })).toBe(60_000)
    expect(delayMs({ delay: 120, timeunit })).toBe(2 * 60 * 60_000)
    expect(delayMs({ delay: 0.5, timeunit })).toBe(30_000)
  })

  it('keeps what the editor saves for each unit it offers', () => {
    // 45 s, 5 min and 2 h, as the editor turns them into minutes
    const saved: PlaylistSettings['timeunit'][] = ['seconds', 'minutes', 'hours']
    expect(
      saved.map((timeunit, index) => delayMs({ delay: [0.75, 5, 120][index], timeunit })),
    ).toEqual([45_000, 300_000, 7_200_000])
  })

  it('waits the shortest interval for a delay that is too short, zero, negative or not a number', () => {
    for (const delay of [1 / 600, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(delayMs({ delay, timeunit: 'minutes' })).toBe(MIN_DELAY_MS)
    }
  })
})

describe('retryDelayMs', () => {
  it('doubles from 2 s and stops at a minute', () => {
    expect([1, 2, 3, 4, 10].map(retryDelayMs)).toEqual([2_000, 4_000, 8_000, 16_000, 60_000])
  })
})

describe('stepPosition', () => {
  it('wraps at both ends', () => {
    expect(stepPosition(2, 1, 3)).toBe(0)
    expect(stepPosition(0, -1, 3)).toBe(2)
    expect(stepPosition(0, 1, 0)).toBe(0)
  })
})

describe('playOrder', () => {
  it('keeps a sequential playlist in order, repeats included', () => {
    expect(playOrder(keys('a', 'b', 'a'), 'sequential')).toEqual(keys('a', 'b', 'a'))
  })

  it('shuffles a random one, led by the item showing when given', () => {
    expect(playOrder(keys('a', 'b', 'c'), 'random', undefined, first)).toEqual(keys('b', 'c', 'a'))
    expect(playOrder(keys('a', 'b', 'c'), 'random', 'steam:c', first)).toEqual(keys('c', 'b', 'a'))
  })
})

describe('step', () => {
  it('moves along a sequential cycle and wraps', () => {
    expect(step({ sequence: keys('a', 'b'), position: 1 }, 1, 'sequential')).toEqual({
      sequence: keys('a', 'b'),
      position: 0,
    })
  })

  it('shuffles a random cycle again when it wraps forward, led by the item just shown', () => {
    expect(step({ sequence: keys('b', 'c', 'a'), position: 2 }, 1, 'random', first)).toEqual({
      sequence: keys('a', 'c', 'b'),
      position: 1,
    })
  })

  it('steps back through the saved order of a random cycle, without shuffling', () => {
    expect(step({ sequence: keys('b', 'c', 'a'), position: 0 }, -1, 'random', first)).toEqual({
      sequence: keys('b', 'c', 'a'),
      position: 2,
    })
  })
})

describe('skip', () => {
  it('walks the cycle as it is, either way, and never shuffles it again at the end', () => {
    const sequence = keys('b', 'c', 'a')
    expect(skip({ sequence, position: 2 }, 1)).toEqual({ sequence, position: 0 })
    expect(skip({ sequence, position: 0 }, -1)).toEqual({ sequence, position: 2 })
  })
})

describe('reorder', () => {
  it('keeps the item showing at its new place', () => {
    expect(
      reorder({ sequence: keys('a', 'b', 'c'), position: 1 }, keys('c', 'b'), 'sequential'),
    ).toEqual({
      sequence: keys('c', 'b'),
      position: 1,
      kept: true,
    })
    expect(
      reorder({ sequence: keys('a', 'b', 'c'), position: 1 }, keys('b', 'a'), 'sequential'),
    ).toEqual({
      sequence: keys('b', 'a'),
      position: 0,
      kept: true,
    })
  })

  it('keeps the same place for an item that repeats', () => {
    expect(
      reorder(
        { sequence: keys('a', 'b', 'a'), position: 2 },
        keys('a', 'b', 'a', 'c'),
        'sequential',
      ),
    ).toMatchObject({ position: 2, kept: true })
  })

  it('points at the item that took the place of one removed', () => {
    expect(
      reorder({ sequence: keys('a', 'b', 'c'), position: 2 }, keys('a', 'b'), 'sequential'),
    ).toEqual({
      sequence: keys('a', 'b'),
      position: 1,
      kept: false,
    })
  })

  it('leads a random cycle with the item showing', () => {
    expect(
      reorder({ sequence: keys('a', 'b'), position: 1 }, keys('a', 'b', 'c'), 'random', first),
    ).toEqual({
      sequence: keys('b', 'c', 'a'),
      position: 0,
      kept: true,
    })
  })
})

describe('planRecovery', () => {
  it('plans each saved phase from the row alone', () => {
    expect(planRecovery({ phase: 'applying', dueAt: null }, 100)).toEqual({ kind: 'reapply' })
    // A retry after a failed show, still to come, and one that came while the app was down
    expect(planRecovery({ phase: 'applying', dueAt: 150 }, 100)).toEqual({
      kind: 'retry-later',
      remainingMs: 50,
    })
    expect(planRecovery({ phase: 'applying', dueAt: 90 }, 100)).toEqual({ kind: 'reapply' })
    expect(planRecovery({ phase: 'paused', dueAt: null }, 100)).toEqual({ kind: 'restore-paused' })
    expect(planRecovery({ phase: 'waiting', dueAt: 160 }, 100)).toEqual({
      kind: 'restore-and-wait',
      remainingMs: 60,
    })
    expect(planRecovery({ phase: 'waiting', dueAt: 100 }, 100)).toEqual({ kind: 'switch-now' })
    expect(planRecovery({ phase: 'waiting', dueAt: 50 }, 100)).toEqual({ kind: 'switch-now' })
  })
})

describe('a day and night playlist', () => {
  const playlist = {
    id: 'a',
    name: 'A',
    items: keys('a', 'b'),
    settings: DEFAULT_PLAYLIST_SETTINGS,
    dayNight: { ...DEFAULT_DAY_NIGHT, items: keys('x', 'y', 'z') },
  }
  const day = { sequence: keys('a', 'b'), position: 0, half: 'day' as const, parked: null }

  it('starts the other list from the top, and later goes on after what it showed last', () => {
    const night = moveOn(day, playlist, 'night')
    expect(night).toEqual({
      sequence: keys('x', 'y', 'z'),
      position: 0,
      half: 'night',
      parked: { sequence: keys('a', 'b'), position: 0 },
    })
    const morning = moveOn(night, playlist, 'day')
    expect(morning).toMatchObject({ half: 'day', sequence: keys('a', 'b'), position: 1 })
    expect(moveOn(morning, playlist, 'night')).toMatchObject({ half: 'night', position: 1 })
  })

  it('steps along the list that plays, both ways', () => {
    expect(moveOn(day, playlist, 'day', -1)).toEqual({ ...day, position: 1 })
  })

  it('keeps the place in both lists through an edit, and drops the other one with the split', () => {
    const night = { ...moveOn(day, playlist, 'night'), position: 2 }
    const edited = { ...playlist, items: keys('c', 'a', 'b') }
    expect(replan(night, edited, 'night', false)).toMatchObject({
      position: 2,
      kept: true,
      parked: { sequence: keys('c', 'a', 'b'), position: 1 },
    })
    // The one the day showed last is gone: the next morning starts with what took its place
    const without = { ...playlist, items: keys('b', 'c') }
    const parked = replan(night, without, 'night', false)
    expect(moveOn(parked, without, 'day')).toMatchObject({ position: 0, sequence: keys('b', 'c') })
    const { dayNight: _gone, ...plain } = playlist
    expect(hasTwoLists(plain)).toBe(false)
    expect(replan(night, plain, 'day', false)).toMatchObject({
      half: 'day',
      kept: false,
      parked: null,
    })
  })
  it('moves over when an edit changes which list plays, from where that list was, but not while paused', () => {
    const night = { ...moveOn(day, playlist, 'night'), position: 1 }
    expect(replan(night, playlist, 'day', false)).toMatchObject({
      half: 'day',
      position: 1,
      kept: false,
      parked: { sequence: keys('x', 'y', 'z'), position: 1 },
    })
    expect(replan(night, playlist, 'day', true)).toEqual({ ...night, kept: true })
  })
})
