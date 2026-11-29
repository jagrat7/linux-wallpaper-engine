import { describe, expect, it } from 'vite-plus/test'
import { parseWallpaperKey, steamWallpaperKey, wallpaperKey } from './wallpaper-key'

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

describe('steamWallpaperKey', () => {
  it('keys a Workshop download, in any Steam library, by its folder name', () => {
    expect(
      steamWallpaperKey('/home/u/.local/share/Steam/steamapps/workshop/content/431960/3785631484'),
    ).toBe('steam:3785631484')
    expect(steamWallpaperKey('/mnt/games/SteamLibrary/steamapps/workshop/content/431960/42/')).toBe(
      'steam:42',
    )
  })

  it('keys a Wallpaper Engine preset by its folder name', () => {
    expect(
      steamWallpaperKey(
        '/home/u/.steam/steam/steamapps/common/wallpaper_engine/assets/presets/octagonal',
      ),
    ).toBe('steam:octagonal')
  })

  it('is null for any other path', () => {
    expect(steamWallpaperKey('/home/u/Pictures/forest')).toBeNull()
    expect(steamWallpaperKey('steamapps/workshop/content/431960/42')).toBeNull()
    expect(steamWallpaperKey('/steamapps/workshop/content/431960')).toBeNull()
    expect(steamWallpaperKey('/x/steamapps/workshop/content/999/42')).toBeNull()
    expect(steamWallpaperKey('/x/steamapps/workshop/content/431960/../431960/42')).toBeNull()
    expect(steamWallpaperKey('3785631484')).toBeNull()
  })
})
