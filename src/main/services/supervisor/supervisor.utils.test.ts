import { describe, expect, it, vi } from 'vite-plus/test'
import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import { distinctPlacements } from './supervisor.utils'

// The renderers these utils pick from read the store, which needs Electron
vi.mock('../store', () => ({ storeService: {} }))

describe('distinctPlacements', () => {
  it('gives each screen to the last placement naming it and drops empty ones', () => {
    const item: ScreenItem = {
      kind: 'wallpaper-engine',
      wallpaperId: 'steam:1',
      options: { backgroundId: '/wp/1' },
    }
    const other: ScreenItem = {
      kind: 'wallpaper-engine',
      wallpaperId: 'steam:2',
      options: { backgroundId: '/wp/2' },
    }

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
