import { describe, expect, it } from 'vite-plus/test'
import type { Display } from '@wallpaperx/contracts/display'
import { layoutDisplays } from './display-layout.utils'

const display = (name: string, box: Partial<Display>): Display => ({
  id: name,
  name,
  resolution: '1920x1080',
  width: 1920,
  height: 1080,
  x: 0,
  y: 0,
  refreshRate: 60,
  primary: false,
  connected: true,
  degraded: false,
  ...box,
})

describe('layoutDisplays', () => {
  it('draws screens where they are, a portrait one and one left of the origin included', () => {
    const layout = layoutDisplays([
      display('DP-1', { x: 0, y: 500 }),
      display('DP-2', { x: -1080, y: 0, width: 1080, height: 1920 }),
    ])
    expect(layout.aspectRatio).toBeCloseTo(3000 / 1920)
    expect(layout.screens).toEqual([
      { name: 'DP-1', left: 36, top: (500 / 1920) * 100, width: 64, height: 56.25 },
      { name: 'DP-2', left: 0, top: 0, width: 36, height: 100 },
    ])
  })

  it.each([
    ['every screen is at 0,0', {}],
    ['positions come from a fallback', { x: 5000, degraded: true }],
  ])('puts screens in a row when %s', (_, second) => {
    const { aspectRatio, screens } = layoutDisplays([display('DP-1', {}), display('DP-2', second)])
    expect(aspectRatio).toBeCloseTo(3840 / 1080)
    expect(screens.map(({ left, width }) => [left, width])).toEqual([
      [0, 50],
      [50, 50],
    ])
  })

  it('has no screens to draw when none are connected', () => {
    expect(layoutDisplays([]).screens).toEqual([])
  })
})
