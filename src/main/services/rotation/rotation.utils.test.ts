import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  DEFAULT_DAY_NIGHT,
  DEFAULT_PLAYLIST_SETTINGS,
  PLAYLIST_TIME_UNIT_VALUES,
  type PlaylistSettings,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { params } from '#test/helpers/arbitraries'
import {
  MIN_DELAY_MS,
  delayMs,
  isOrderOf,
  moveOn,
  planRecovery,
  playOrder,
  reorder,
  retryDelayMs,
  skip,
  step,
  stepPosition,
  takeUp,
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

  it('starts on the first new item when the one showing is gone, as a new theme’s own', () => {
    expect(
      reorder(
        { sequence: keys('pick', 'old1', 'old2'), position: 2 },
        keys('pick', 'new1', 'new2', 'new3'),
        'sequential',
      ),
    ).toEqual({ sequence: keys('pick', 'new1', 'new2', 'new3'), position: 1, kept: false })
  })

  const wallpapers = fc.array(fc.constantFrom(...keys('a', 'b', 'c', 'd', 'e')), {
    minLength: 1,
    maxLength: 8,
  })

  it('plays exactly the new wallpapers, on the one showing while it is still among them', () => {
    fc.assert(
      fc.property(
        wallpapers,
        fc.nat(),
        wallpapers,
        fc.constantFrom('sequential', 'random'),
        (sequence, at, next, order) => {
          const position = at % sequence.length
          const result = reorder({ sequence, position }, next, order)
          expect(isOrderOf(result.sequence, next, order)).toBe(true)
          expect(result.kept).toBe(next.includes(sequence[position]))
          const shown = result.sequence[result.position]
          if (result.kept) expect(shown).toBe(sequence[position])
          // Something new shows at once, when there is any
          else if (next.some((id) => !sequence.includes(id))) expect(sequence).not.toContain(shown)
          else expect(next).toContain(shown)
        },
      ),
      params(500),
    )
  })

  it('shuffles what is left of a sequential cycle once the playlist is random', () => {
    const sequence = keys('a', 'b', 'c', 'd')
    expect(reorder({ sequence, position: 1 }, sequence, 'random', first)).toEqual({
      sequence: keys('a', 'b', 'd', 'c'),
      position: 1,
      kept: true,
    })
  })

  it('goes on with a random cycle: what played stays behind it, and nothing moves when nothing changed', () => {
    fc.assert(
      fc.property(
        fc.shuffledSubarray(keys('a', 'b', 'c', 'd', 'e', 'f'), { minLength: 1 }),
        fc.nat(),
        fc.subarray(keys('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'), { minLength: 1 }),
        (sequence, at, next) => {
          const position = at % sequence.length
          const state = { sequence, position }
          expect(reorder(state, sequence.toReversed(), 'random')).toEqual({ ...state, kept: true })

          const result = reorder(state, next, 'random')
          const played = sequence.slice(0, position).filter((id) => next.includes(id))
          expect(result.sequence.slice(0, played.length)).toEqual(played)
          if (result.kept) expect(result.position).toBe(played.length)
        },
      ),
      params(500),
    )
  })
})

describe('isOrderOf', () => {
  it('tells apart repeats and, unless random, the order', () => {
    expect(isOrderOf(keys('a', 'b'), keys('b', 'a'), 'random')).toBe(true)
    expect(isOrderOf(keys('a', 'b'), keys('b', 'a'), 'sequential')).toBe(false)
    expect(isOrderOf(keys('a', 'a', 'b'), keys('a', 'b', 'b'), 'random')).toBe(false)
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
  const settings = DEFAULT_PLAYLIST_SETTINGS
  const [day, night] = [keys('a', 'b'), keys('x', 'y', 'z')]
  const byDay = {
    settings,
    dayNight: DEFAULT_DAY_NIGHT,
    half: 'day',
    wallpapers: day,
    resting: night,
  } as const
  const byNight = { ...byDay, half: 'night', wallpapers: night, resting: day } as const
  const morning = { sequence: day, position: 0, half: 'day' as const, parked: null }
  const waiting = {
    screen: 'DP-1',
    playlistId: 'a',
    revision: 1,
    phase: 'waiting',
    dueAt: 50,
    remainingMs: null,
    failures: 0,
  } as const

  it('starts the other list from the top, and later goes on after what it showed last', () => {
    const evening = moveOn(morning, byNight)
    expect(evening).toEqual({
      sequence: night,
      position: 0,
      half: 'night',
      parked: { sequence: day, position: 0 },
    })
    const next = moveOn(evening, byDay)
    expect(next).toMatchObject({ half: 'day', sequence: day, position: 1 })
    expect(moveOn(next, byNight)).toMatchObject({ half: 'night', position: 1 })
  })

  it('steps along the list that plays, both ways', () => {
    expect(moveOn(morning, byDay, -1)).toEqual({ ...morning, position: 1 })
  })

  it('goes on in a list that was edited while the other played', () => {
    const evening = moveOn(morning, byNight)
    const added = { ...byDay, wallpapers: keys('c', 'a', 'b') }
    expect(moveOn(evening, added)).toMatchObject({ sequence: keys('c', 'a', 'b'), position: 2 })
    // The one it showed last is gone: it starts with what took its place
    const removed = { ...byDay, wallpapers: keys('b') }
    expect(moveOn(evening, removed)).toMatchObject({ sequence: keys('b'), position: 0 })
  })

  it('moves over when it is the other list’s turn, but not while paused', () => {
    const evening = { ...waiting, ...moveOn(morning, byNight) }
    expect(takeUp(evening, byDay, 0)).toMatchObject({ half: 'day', position: 1, phase: 'applying' })
    const paused = { ...evening, phase: 'paused', dueAt: null, remainingMs: 40 } as const
    expect(takeUp(paused, byDay, 0)).toEqual(paused)
  })

  it('keeps the wallpaper showing when the split goes and the playlist still has it', () => {
    const { dayNight: _gone, ...split } = byDay
    const evening = { ...waiting, ...moveOn(morning, byNight) }
    const plain = { ...split, wallpapers: keys('a', 'x'), resting: [] }
    expect(takeUp(evening, plain, 0)).toMatchObject({
      half: 'day',
      parked: null,
      position: 1,
      phase: 'waiting',
    })
    expect(takeUp(evening, { ...plain, wallpapers: day }, 0)).toMatchObject({
      half: 'day',
      position: 0,
      phase: 'applying',
    })
  })
})
