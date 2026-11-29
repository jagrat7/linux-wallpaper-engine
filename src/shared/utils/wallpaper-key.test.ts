import { describe, expect, it } from 'vite-plus/test'
import { parseWallpaperKey, wallpaperKey } from './wallpaper-key'

describe('wallpaperKey', () => {
  it('puts the provider before the id', () => {
    expect(wallpaperKey('steam', '3785631484')).toBe('steam:3785631484')
  })

  it('reads back what it built, even when the id holds colons', () => {
    const key = wallpaperKey('git', 'dharmx/walls:nature/lake.jpg')
    expect(parseWallpaperKey(key)).toEqual({ provider: 'git', id: 'dharmx/walls:nature/lake.jpg' })
  })
})

describe('parseWallpaperKey', () => {
  it.each(['3785631484', 'steam:', 'itch:123', ':123', ''])('rejects %j', (key) => {
    expect(parseWallpaperKey(key)).toBeNull()
  })
})
