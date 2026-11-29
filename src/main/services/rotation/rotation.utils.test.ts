import { describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '../../../shared/contracts/app'
import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import {
  DEFAULT_PLAYLIST_SETTINGS,
  PLAYLIST_TIME_UNIT_VALUES,
  type Playlist,
  type PlaylistSettings,
} from '../../../shared/contracts/playlist'
import type { WallpaperKey } from '../../../shared/contracts/provider'
import {
  MIN_DELAY_MS,
  delayMs,
  planRecovery,
  playOrder,
  reorder,
  retryDelayMs,
  rotationItem,
  showsSame,
  skip,
  step,
  stepPosition,
} from './rotation.utils'

vi.mock('../renderers/renderer', () => ({ WINDOW_SCREEN: 'default' }))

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

describe('rotationItem', () => {
  const playlist: Pick<Playlist, 'id' | 'settings'> = {
    id: 'mix',
    settings: { ...DEFAULT_PLAYLIST_SETTINGS, overrides: { volume: 10, scaling: 'fit' } },
  }

  it('shows one wallpaper with the settings and the playlist’s overrides over them', () => {
    const item = rotationItem('DP-1', 'steam:a', '/wp/a', playlist, {
      ...DEFAULT_SETTINGS,
      fps: 60,
      volume: 80,
    })

    expect(item).toEqual({
      kind: 'wallpaper-engine',
      wallpaperId: 'steam:a',
      playlistId: 'mix',
      options: expect.objectContaining({
        backgroundId: '/wp/a',
        screen: 'DP-1',
        fps: 60,
        volume: 10,
        scaling: 'fit',
        windowed: undefined,
      }),
    })
  })

  it('draws in the window only on the window-mode screen', () => {
    const settings = { ...DEFAULT_SETTINGS, windowMode: true, windowGeometry: '800x600' }

    expect(rotationItem('default', 'steam:a', '/wp/a', playlist, settings).options).toMatchObject({
      screen: undefined,
      windowed: { x: 0, y: 0, width: 800, height: 600 },
    })
    expect(
      rotationItem('DP-1', 'steam:a', '/wp/a', playlist, settings).options.windowed,
    ).toBeUndefined()
  })
})

describe('showsSame', () => {
  const shown: ScreenItem = {
    kind: 'wallpaper-engine',
    wallpaperId: 'steam:a',
    playlistId: 'mix',
    options: { backgroundId: '/wp/a', screen: 'DP-1', volume: 80 },
  }

  it('matches the same wallpaper and options, whatever screen the supervisor recorded', () => {
    expect(showsSame(shown, { ...shown, options: { backgroundId: '/wp/a', volume: 80 } })).toBe(
      true,
    )
  })

  it('tells apart a change of options, wallpaper or playlist', () => {
    expect(showsSame(shown, { ...shown, options: { ...shown.options, volume: 20 } })).toBe(false)
    expect(showsSame(shown, { ...shown, wallpaperId: 'steam:b' })).toBe(false)
    expect(showsSame(shown, { ...shown, playlistId: 'other' })).toBe(false)
  })
})
