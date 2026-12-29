import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import {
  PROVIDER_DESCRIPTORS,
  PROVIDER_IDS,
  providerDescriptor,
} from '@wallpaperx/contracts/provider'
import { REMOTE_IDS } from '@wallpaperx/contracts/remote'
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

  it("calls a Steam wallpaper in Wallpaper Engine's projects folder a project", () => {
    const path =
      '/home/u/.local/share/Steam/steamapps/common/wallpaper_engine/projects/myprojects/wpx-dusk'
    expect(wallpaperSource({ provider: 'steam', path })).toEqual({
      label: 'Steam Wallpaper Engine',
      detail: { kind: 'project' },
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

describe('for any provider and Workshop id', () => {
  it('names a wallpaper by its provider as Providers lists it, and a Steam one by its Workshop item or as a preset', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...PROVIDER_IDS),
        fc.option(fc.stringMatching(/^[1-9][0-9]{0,11}$/), { nil: undefined }),
        (provider, workshopId) => {
          const label = providerDescriptor(provider).label
          expect(wallpaperSource({ provider, workshopId })).toEqual(
            provider !== 'steam'
              ? { label }
              : workshopId
                ? {
                    label,
                    detail: {
                      kind: 'workshop-item',
                      workshopId,
                      url: `https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`,
                    },
                  }
                : { label, detail: { kind: 'preset' } },
          )
        },
      ),
      params(100),
    )
  })

  it('lists each provider once under its label, and Browse offers exactly the ones with a remote', () => {
    expect(PROVIDER_DESCRIPTORS.map(({ id, label }) => [id, label])).toEqual([
      ['steam', 'Steam Wallpaper Engine'],
      ['wallhaven', 'Wallhaven'],
      ['dharmx', 'dharmx'],
      ['bjarneo', 'bjarneo'],
      ['local', 'Local folders'],
      ['theme', 'Desktop themes'],
    ])
    expect(PROVIDER_DESCRIPTORS.filter(({ hasRemote }) => hasRemote).map(({ id }) => id)).toEqual([
      ...REMOTE_IDS,
    ])
  })
})
