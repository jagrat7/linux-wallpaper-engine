import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import { PROVIDER_IDS } from '@wallpaperx/contracts/provider'
import { parseWallpaperKey, steamWallpaperKey, wallpaperKey } from './wallpaper-key'
describe('wallpaperKey', () => {
  it('puts the provider before the id', () => {
    expect(wallpaperKey('steam', '3785631484')).toBe('steam:3785631484')
  })

  it('reads back what it built, even when the id holds colons', () => {
    const key = wallpaperKey('dharmx', 'nature/lake: dawn.jpg')
    expect(parseWallpaperKey(key)).toEqual({ provider: 'dharmx', id: 'nature/lake: dawn.jpg' })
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

  it("keys a project saved by Wallpaper Engine's editor or the Create page by its folder name", () => {
    expect(
      steamWallpaperKey(
        '/home/u/.local/share/Steam/steamapps/common/wallpaper_engine/projects/myprojects/wpx-dusk',
      ),
    ).toBe('steam:wpx-dusk')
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

// ── Wallpaper keys ─────────────────────────────────────────────────────────

const segment = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 10 })
  .filter((value) => !value.includes('/') && value !== '.' && value !== '..')
const STEAM_PARENTS = [
  `steamapps/workshop/content/${WALLPAPER_ENGINE_APP_ID}`,
  'steamapps/common/wallpaper_engine/assets/presets',
  'steamapps/common/wallpaper_engine/projects/myprojects',
]

describe('wallpaper keys', () => {
  it('parse back to the provider and id they were made from, colons in the id included', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PROVIDER_IDS), fc.string({ minLength: 1 }), (provider, id) => {
        expect(parseWallpaperKey(wallpaperKey(provider, id))).toEqual({ provider, id })
      }),
      params(200),
    )
  })

  it('name no provider for an unknown prefix, no colon, or no id', () => {
    fc.assert(
      fc.property(
        fc
          .string()
          .filter(
            (prefix) =>
              !prefix.includes(':') && !(PROVIDER_IDS as readonly string[]).includes(prefix),
          ),
        fc.string(),
        fc.constantFrom(...PROVIDER_IDS),
        (prefix, id, provider) => {
          expect(parseWallpaperKey(`${prefix}:${id}`)).toBeNull()
          expect(parseWallpaperKey(prefix)).toBeNull()
          expect(parseWallpaperKey(`${provider}:`)).toBeNull()
        },
      ),
      params(200),
    )
  })

  it('key a Steam folder by its last segment, wherever the library is and however it is spelled', () => {
    fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 4 }),
        fc.constantFrom(...STEAM_PARENTS),
        segment,
        fc.constantFrom('/', '//'),
        fc.constantFrom('', '/'),
        (root, parent, id, slash, trailing) => {
          const folder = `/${[...root, parent].join(slash)}${slash}${id}${trailing}`
          expect(steamWallpaperKey(folder)).toBe(`steam:${id}`)
        },
      ),
      params(200),
    )
  })

  it('key nothing for a relative path, a dot segment, or a folder outside the two Steam folders', () => {
    fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 3 }),
        fc.constantFrom(...STEAM_PARENTS),
        segment,
        fc.integer({ min: 0, max: 5 }),
        fc.constantFrom('.', '..'),
        (root, parent, id, at, dot) => {
          const parts = [...root, parent, id]
          expect(steamWallpaperKey(parts.join('/'))).toBeNull()
          const dotted = parts.toSpliced(Math.min(at, parts.length - 1), 0, dot)
          expect(steamWallpaperKey(`/${dotted.join('/')}`)).toBeNull()
          expect(steamWallpaperKey(`/${[...root, `${parent}x`, id].join('/')}`)).toBeNull()
          expect(steamWallpaperKey(`/${[...root, parent].join('/')}`)).toBeNull()
        },
      ),
      params(200),
    )
  })
})
