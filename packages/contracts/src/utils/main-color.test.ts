import { describe, expect, it } from 'vite-plus/test'
import { WALLPAPER_COLORS, type CustomColor } from '../color'
import { mainColor, matchesColor } from './main-color'

const pixels = (hex: string, count = 1) =>
  Array.from({ length: count }, () => [
    ...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)),
    255,
  ]).flat()

describe('mainColor', () => {
  it.each(WALLPAPER_COLORS.map(({ value, swatch }) => [value, swatch]))(
    'reads the %s swatch as itself',
    (value, swatch) => {
      expect(mainColor(pixels(swatch))).toBe(swatch)
      const matching = WALLPAPER_COLORS.filter((color) => matchesColor(swatch, color.value))
      expect(matching.map((color) => color.value)).toEqual([value])
    },
  )

  it('lets a vivid subject win over a larger dull background', () => {
    expect(mainColor([...pixels('#808080', 3), ...pixels('#e01020', 1)])).toBe('#e01020')
  })

  it('reads black, white and a transparent picture as grey', () => {
    for (const picture of [pixels('#000000'), pixels('#ffffff'), [0, 0, 0, 0]])
      expect(matchesColor(mainColor(picture), 'grey')).toBe(true)
  })
})

const matching = (color: CustomColor, pictures: CustomColor[]) =>
  pictures.filter((picture) => matchesColor(picture, color))

describe('matchesColor with a colour of the user', () => {
  it('takes pictures near it in hue and brightness, across the end of the wheel too', () => {
    expect(matching('#8b4513', ['#7a4a20', '#ff8c1a', '#13458b'])).toEqual(['#7a4a20'])
    expect(matching('#e01020', ['#e02010', '#e01040', '#10e020'])).toEqual(['#e02010', '#e01040'])
  })

  it('keeps white, black and colours apart', () => {
    expect(matching('#ffffff', ['#f0f0f0', '#101010', '#ff2020'])).toEqual(['#f0f0f0'])
    expect(matching('#000000', ['#f0f0f0', '#101010', '#202060'])).toEqual(['#101010'])
  })
})
