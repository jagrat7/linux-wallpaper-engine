import { describe, expect, it } from 'vite-plus/test'
import { wallpaperSource, workshopItemUrl } from './wallpaper-source'

describe('wallpaperSource', () => {
  it('names a Workshop download by its item and links to its Workshop page', () => {
    expect(wallpaperSource({ provider: 'steam', workshopId: '3785631484' })).toEqual({
      label: 'Steam Wallpaper Engine',
      detail: {
        kind: 'workshop-item',
        workshopId: '3785631484',
        url: 'https://steamcommunity.com/sharedfiles/filedetails/?id=3785631484',
      },
    })
  })

  it('calls a Steam wallpaper without a Workshop id a preset', () => {
    expect(wallpaperSource({ provider: 'steam' })).toEqual({
      label: 'Steam Wallpaper Engine',
      detail: { kind: 'preset' },
    })
  })

  it('gives other providers their label only', () => {
    expect(wallpaperSource({ provider: 'local' })).toEqual({ label: 'Local folders' })
  })
})

describe('workshopItemUrl', () => {
  it('links to the Workshop item page', () => {
    expect(workshopItemUrl('42')).toBe('https://steamcommunity.com/sharedfiles/filedetails/?id=42')
  })
})
