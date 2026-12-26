import { describe, expect, it } from 'vite-plus/test'
import {
  resolveTargetScreen,
  wallpaperAction,
  type WallpaperState,
} from './wallpaper-actions.utils'

const IDLE: WallpaperState = {
  path: null,
  activeScreens: [],
  isApplying: false,
  downloadPercent: null,
}
const SCENE = { kind: 'wallpaper-engine', type: 'scene' } as const
const PATH = '/walls/forest'

describe('wallpaperAction', () => {
  it.each<[string, Partial<WallpaperState>]>([
    ['download', {}],
    ['downloading', { downloadPercent: 0 }],
    ['apply', { path: PATH }],
    // The library lists the file before the remote drops the finished download
    ['apply', { path: PATH, downloadPercent: 100 }],
    ['applying', { path: PATH, isApplying: true }],
    ['applying', { path: PATH, isApplying: true, activeScreens: ['DP-1'] }],
    ['stop', { path: PATH, activeScreens: ['DP-1'] }],
  ])('offers %s', (action, state) => {
    expect(wallpaperAction(SCENE, { ...IDLE, ...state })).toBe(action)
  })

  it.each([
    { kind: 'wallpaper-engine', type: 'application' },
    { kind: 'video', type: 'video' },
  ] as const)('offers nothing for what nothing here can draw: $kind, $type', (wallpaper) => {
    expect(wallpaperAction(wallpaper, IDLE)).toBeUndefined()
    expect(wallpaperAction(wallpaper, { ...IDLE, path: PATH })).toBeUndefined()
  })
})

describe('resolveTargetScreen', () => {
  const screens = [{ name: 'DP-1' }, { name: 'HDMI-A-1' }]
  const picked = { screen: 'HDMI-A-1', itemId: PATH }

  it('targets the screen last picked for the same wallpaper', () => {
    expect(resolveTargetScreen(screens, picked, PATH)).toBe('HDMI-A-1')
    expect(resolveTargetScreen(undefined, picked, PATH)).toBe('HDMI-A-1')
  })

  it('targets every screen for another wallpaper, one screen or an unplugged one', () => {
    expect(resolveTargetScreen(screens, null, PATH)).toBeNull()
    expect(resolveTargetScreen(screens, picked, '/walls/other')).toBeNull()
    expect(resolveTargetScreen([{ name: 'HDMI-A-1' }], picked, PATH)).toBeNull()
    expect(resolveTargetScreen([{ name: 'DP-1' }, { name: 'DP-2' }], picked, PATH)).toBeNull()
  })
})
