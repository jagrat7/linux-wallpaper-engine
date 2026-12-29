import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import type { PlaylistItem } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { SystemTheme } from '@wallpaperx/contracts/theme'
import { params } from '#test/helpers/arbitraries'
import { resolveItems } from './playlist.utils'

// What a playlist's items stand for, against a slow reading of the rules
// (docs/adr/0016-every-playlist-is-smart.md).

const THEMES = ['nord', 'nord-light', 'gruvbox']
const THEME_WALLPAPERS: WallpaperKey[] = [
  'theme:gruvbox/1.png',
  'theme:nord-light/1.png',
  'theme:nord/1.png',
  'theme:nord/2.png',
]
const scheme = fc.constantFrom('dark', 'light')
const theme: fc.Arbitrary<Pick<SystemTheme, 'scheme' | 'name'>> = fc.record({
  scheme,
  name: fc.constantFrom(null, ...THEMES, 'unknown'),
})
const when = fc.record(
  {
    scheme,
    themes: fc
      .tuple(fc.constantFrom(...THEMES), fc.subarray(THEMES))
      .map(([first, rest]): [string, ...string[]] => [first, ...rest]),
  },
  { requiredKeys: [] },
)
const item: fc.Arbitrary<PlaylistItem> = fc
  .tuple(
    fc.oneof(
      fc
        .constantFrom<WallpaperKey>('steam:1', 'steam:2', ...THEME_WALLPAPERS)
        .map((id) => ({ kind: 'wallpaper' as const, id })),
      fc.constant({ kind: 'theme' as const }),
    ),
    fc.option(when, { nil: undefined }),
  )
  .map(([rule, plays]) => (plays ? { ...rule, when: plays } : rule))

describe('resolveItems', () => {
  it('plays what is picked where and as often as it is, and the theme’s others once, only while the theme matches', () => {
    fc.assert(
      fc.property(fc.array(item, { maxLength: 8 }), theme, (items, desktop) => {
        const active = items.filter(
          ({ when: plays }) =>
            (!plays?.scheme || plays.scheme === desktop.scheme) &&
            (!plays?.themes || plays.themes.some((name) => name === desktop.name)),
        )
        const picks = active.flatMap((one) => (one.kind === 'wallpaper' ? [one.id] : []))
        const own = THEME_WALLPAPERS.filter((id) => id.split('/')[0] === `theme:${desktop.name}`)
        const rest = own.filter((id) => !picks.includes(id))

        const result = resolveItems(items, desktop, THEME_WALLPAPERS)
        // Take the theme's others out, and the picks are left, in order
        expect(result.filter((id) => !rest.includes(id))).toEqual(picks)
        // They come together, once, where the first theme item is
        const ruled = active.some(({ kind }) => kind === 'theme') ? rest : []
        expect(result.filter((id) => rest.includes(id))).toEqual(ruled)
        if (ruled.length > 0) {
          const before = active.findIndex(({ kind }) => kind === 'theme')
          expect(result.indexOf(ruled[0])).toBe(before)
        }
      }),
      params(500),
    )
  })
})
