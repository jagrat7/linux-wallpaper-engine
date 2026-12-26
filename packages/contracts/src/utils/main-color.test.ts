import { describe, expect, it } from 'vite-plus/test'
import { WALLPAPER_COLORS } from '../color'
import { mainColor } from './main-color'

const pixels = (hex: string, count = 1) =>
  Array.from({ length: count }, () => [
    ...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)),
    255,
  ]).flat()

describe('mainColor', () => {
  it.each(WALLPAPER_COLORS.map(({ value, swatch }) => [value, swatch]))(
    'reads the %s swatch as itself',
    (value, swatch) => {
      expect(mainColor(pixels(swatch))).toBe(value)
    },
  )

  it('lets a vivid subject win over a larger dull background', () => {
    expect(mainColor([...pixels('#808080', 3), ...pixels('#e01020', 1)])).toBe('red')
  })

  it('reads black, white and a transparent picture as grey', () => {
    expect(mainColor(pixels('#000000'))).toBe('grey')
    expect(mainColor(pixels('#ffffff'))).toBe('grey')
    expect(mainColor([0, 0, 0, 0])).toBe('grey')
  })
})
