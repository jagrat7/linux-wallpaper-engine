import { describe, expect, it } from 'vite-plus/test'
import { themeWallpaperTitle } from './theme.utils'

describe('themeWallpaperTitle', () => {
  it('reads as words, without the number that orders the file', () => {
    expect(themeWallpaperTitle('1-tree-tops')).toBe('Tree tops')
    expect(themeWallpaperTitle('omarchy')).toBe('Omarchy')
    expect(themeWallpaperTitle('2077')).toBe('2077')
    expect(themeWallpaperTitle('10_night city')).toBe('Night city')
  })
})
