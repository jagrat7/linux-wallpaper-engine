import { describe, expect, it, vi } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '../../../shared/contracts/app'
import type { ScreenItem, Wallpaper } from '../../../shared/contracts/wallpaper'
import type { ScreenState } from '../supervisor/supervisor'
import {
  applyOutcome,
  buildApplyOptions,
  pickRandomWallpaper,
  reapplyPlacements,
} from './wallpaper.utils'

// The renderers read the store, which needs Electron; these utils only need the window screen's name
vi.mock('../renderers/renderer', () => ({ WINDOW_SCREEN: 'default' }))
import { escapeRegExp } from '../../utils/host'

const makeWallpaper = (path: string): Wallpaper => ({
  id: path,
  provider: 'steam',
  kind: 'wallpaper-engine',
  title: path,
  author: 'Author',
  type: 'scene',
  thumbnail: '',
  resolution: { width: 1920, height: 1080 },
  fileSize: 0,
  dateAdded: 0,
  tags: [],
  installed: true,
  path,
})

describe('pickRandomWallpaper', () => {
  const WALLPAPERS = ['/wp/a', '/wp/b', '/wp/c'].map(makeWallpaper)

  it('only picks from the unused pool, by wallpaper id', () => {
    const activeIds = new Set(['steam:/wp/a', 'steam:/wp/b'])
    for (let i = 0; i < 50; i++) {
      expect(pickRandomWallpaper(WALLPAPERS, activeIds).path).toBe('/wp/c')
    }
  })

  it('falls back to the full list when everything is active', () => {
    const activeIds = new Set(WALLPAPERS.map((w) => `steam:${w.id}`))
    const pick = pickRandomWallpaper(WALLPAPERS, activeIds)
    expect(WALLPAPERS).toContain(pick)
  })
})

describe('buildApplyOptions', () => {
  it('fills options from global settings', () => {
    const options = buildApplyOptions(DEFAULT_SETTINGS, { backgroundId: '/wp/a' })

    expect(options).toEqual({
      backgroundId: '/wp/a',
      screen: undefined,
      scaling: DEFAULT_SETTINGS.defaultScaling,
      fps: DEFAULT_SETTINGS.fps,
      volume: DEFAULT_SETTINGS.volume,
      silent: DEFAULT_SETTINGS.silent,
      noAutomute: DEFAULT_SETTINGS.noAutomute,
      noAudioProcessing: !DEFAULT_SETTINGS.audioProcessing,
      disableMouse: DEFAULT_SETTINGS.disableMouse,
      disableParallax: DEFAULT_SETTINGS.disableParallax,
      disableParticles: DEFAULT_SETTINGS.disableParticles,
      noFullscreenPause: !DEFAULT_SETTINGS.pauseOnFullscreen,
      windowed: undefined,
    })
  })

  it('lets input values override global settings', () => {
    const options = buildApplyOptions(DEFAULT_SETTINGS, {
      backgroundId: '/wp/a',
      screen: 'HDMI-1',
      fps: 144,
      volume: 30,
      silent: true,
      scaling: 'stretch',
    })

    expect(options.fps).toBe(144)
    expect(options.volume).toBe(30)
    expect(options.silent).toBe(true)
    expect(options.scaling).toBe('stretch')
    expect(options.screen).toBe('HDMI-1')
  })

  it('uses parsed window geometry in window mode', () => {
    const options = buildApplyOptions(
      {
        ...DEFAULT_SETTINGS,
        windowMode: true,
        windowGeometry: '800x600',
      },
      { backgroundId: '/wp/a' },
    )

    expect(options.windowed).toEqual({ x: 0, y: 0, width: 800, height: 600 })
  })

  it('falls back to the emit-flag window mode when geometry is missing', () => {
    const options = buildApplyOptions(
      {
        ...DEFAULT_SETTINGS,
        windowMode: true,
        windowGeometry: null,
      },
      { backgroundId: '/wp/a' },
    )

    expect(options.windowed).toBe('emit-flag')
  })
})

describe('escapeRegExp', () => {
  it('escapes regex metacharacters so interpolated values match literally', () => {
    expect(escapeRegExp('/wp/a.b(c)[d]')).toBe('/wp/a\\.b\\(c\\)\\[d\\]')
  })
})

const state = (item: ScreenItem): ScreenState => ({ item, paused: false, live: true })
const wallpaper = (backgroundId: string, extra = {}): ScreenItem => ({
  kind: 'wallpaper-engine',
  wallpaperId: `steam:${backgroundId.split('/').pop()}`,
  options: { backgroundId, ...extra },
})

describe('reapplyPlacements', () => {
  const settings = { ...DEFAULT_SETTINGS, fps: 24, windowGeometry: '640x480' }

  it('groups screens by wallpaper with current settings, and playlists by id', () => {
    const current = new Map([
      ['eDP-1', state(wallpaper('/wp/1', { fps: 60, scaling: 'fit' }))],
      ['HDMI-1', state(wallpaper('/wp/1'))],
      ['DP-2', state({ ...wallpaper('/wp/2'), playlistId: 'mix' })],
      ['DP-3', state({ ...wallpaper('/wp/3'), playlistId: 'mix' })],
    ])

    expect(reapplyPlacements(current, { ...settings, windowMode: false })).toEqual([
      { screens: ['DP-2', 'DP-3'], item: { ...wallpaper('/wp/2'), playlistId: 'mix' } },
      {
        screens: ['eDP-1', 'HDMI-1'],
        item: {
          kind: 'wallpaper-engine',
          wallpaperId: 'steam:1',
          options: expect.objectContaining({
            backgroundId: '/wp/1',
            fps: 24,
            scaling: 'fit',
            screen: 'eDP-1',
            windowed: undefined,
          }),
        },
      },
    ])
  })

  it('drops the window out of window mode, instead of giving it --screen-root default', () => {
    const current = new Map([
      ['default', state(wallpaper('/wp/1', { windowed: 'emit-flag' }))],
      ['eDP-1', state(wallpaper('/wp/2'))],
    ])

    const placements = reapplyPlacements(current, { ...settings, windowMode: false })

    expect(placements.map((placement) => placement.screens)).toEqual([['eDP-1']])
  })

  it('moves the first screen into the window, paused if it was, when there is no window yet', () => {
    const current = new Map([
      ['eDP-1', { item: { ...wallpaper('/wp/2'), playlistId: 'mix' }, paused: true, live: true }],
      ['HDMI-1', state(wallpaper('/wp/1'))],
    ])

    expect(reapplyPlacements(current, { ...settings, windowMode: true })).toEqual([
      { screens: ['default'], item: { ...wallpaper('/wp/2'), playlistId: 'mix' }, paused: true },
    ])
  })

  it('puts what the window showed into the one window in window mode', () => {
    const current = new Map([
      ['eDP-1', state(wallpaper('/wp/2'))],
      ['default', state(wallpaper('/wp/1'))],
    ])

    expect(reapplyPlacements(current, { ...settings, windowMode: true })).toEqual([
      {
        screens: ['default'],
        item: {
          kind: 'wallpaper-engine',
          wallpaperId: 'steam:1',
          options: expect.objectContaining({
            backgroundId: '/wp/1',
            screen: undefined,
            windowed: { x: 0, y: 0, width: 640, height: 480 },
          }),
        },
        paused: false,
      },
    ])
  })
})

describe('applyOutcome', () => {
  it('fails on a failed start that covers the asked screens, ignoring the rest of a session', () => {
    const result = {
      shown: ['eDP-1'],
      failed: [{ screens: ['HDMI-1'], reason: 'exited-early' as const }],
      pauseFailed: [],
    }

    expect(applyOutcome(result, ['eDP-1'])).toEqual({ success: true, screens: ['eDP-1'] })
    expect(applyOutcome(result, ['HDMI-1'])).toEqual({ success: false })
  })
})
