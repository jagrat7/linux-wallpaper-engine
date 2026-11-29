import { describe, expect, it, vi } from 'vite-plus/test'
import type { RenderSession } from '../renderers/renderer'
import { distinctPlacements, entriesFromSaved, toSavedScreens } from './supervisor.utils'

// The renderers these utils pick from read the store, which needs Electron
vi.mock('../store', () => ({ storeService: {} }))

const session = (screens: string[]): RenderSession => ({ screens, stop: async () => undefined })

describe('saved screens', () => {
  it('round-trips screens through the store shape the current release writes', () => {
    const shared = session(['eDP-1', 'HDMI-1'])
    const saved = toSavedScreens(
      new Map([
        [
          'eDP-1',
          {
            item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1', screen: 'eDP-1' } },
            paused: false,
            session: shared,
          },
        ],
        [
          'HDMI-1',
          {
            item: {
              kind: 'wallpaper-engine',
              options: { backgroundId: '/wp/1', screen: 'HDMI-1' },
            },
            paused: true,
            session: shared,
          },
        ],
        [
          'DP-2',
          {
            item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/2' }, playlist: 'Mix' },
            paused: false,
          },
        ],
      ]),
    )

    expect(saved).toEqual({
      activeWallpapers: {
        'eDP-1': { backgroundId: '/wp/1', screen: 'eDP-1' },
        'HDMI-1': { backgroundId: '/wp/1', screen: 'HDMI-1' },
        'DP-2': { backgroundId: '/wp/2' },
      },
      activePlaylists: { 'DP-2': { name: 'Mix', screen: 'DP-2' } },
      pausedScreens: ['HDMI-1'],
      screenGroups: {
        'eDP-1': ['eDP-1', 'HDMI-1'],
        'HDMI-1': ['eDP-1', 'HDMI-1'],
        'DP-2': ['DP-2'],
      },
    })

    const restored = entriesFromSaved(saved)
    expect(restored.get('DP-2')).toEqual({
      item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/2' }, playlist: 'Mix' },
      paused: false,
    })
    expect(restored.get('HDMI-1')).toEqual({
      item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1', screen: 'HDMI-1' } },
      paused: true,
    })
  })

  it('reads a screen saved without a pause mark or playlist as a playing wallpaper', () => {
    const restored = entriesFromSaved({ activeWallpapers: { 'eDP-1': { backgroundId: '/wp/1' } } })

    expect(restored.get('eDP-1')).toEqual({
      item: { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1' } },
      paused: false,
    })
  })
})

describe('distinctPlacements', () => {
  it('gives each screen to the last placement naming it and drops empty ones', () => {
    const item = { kind: 'wallpaper-engine', options: { backgroundId: '/wp/1' } } as const
    const other = { kind: 'wallpaper-engine', options: { backgroundId: '/wp/2' } } as const

    expect(
      distinctPlacements([
        { screens: ['eDP-1', 'HDMI-1', 'eDP-1'], item },
        { screens: ['HDMI-1'], item: other },
        { screens: [], item },
      ]),
    ).toEqual([
      { screens: ['eDP-1'], item },
      { screens: ['HDMI-1'], item: other },
    ])
  })
})
