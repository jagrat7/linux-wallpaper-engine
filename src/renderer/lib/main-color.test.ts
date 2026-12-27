import { describe, expect, it } from 'vite-plus/test'
import { WALLPAPER_COLORS, type CustomColor } from '@wallpaperx/contracts/color'
import { mainColors, matchesColor } from './main-color'

const pixels = (hex: string, count = 1) =>
  Array.from({ length: count }, () => [
    ...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)),
    255,
  ]).flat()

describe('mainColors', () => {
  it.each(WALLPAPER_COLORS.map(({ value, swatch }) => [value, swatch]))(
    'reads the %s swatch as itself',
    (value, swatch) => {
      expect(mainColors(pixels(swatch))).toEqual([{ name: value, hex: swatch }])
    },
  )

  it('lets a vivid subject win over a larger dull background', () => {
    expect(mainColors([...pixels('#808080', 3), ...pixels('#e01020', 1)])).toEqual([
      { name: 'red', hex: '#e01020' },
    ])
  })

  it('lists the three strongest colours, strongest first', () => {
    const picture = mainColors([
      ...pixels('#2f7fd6', 5),
      ...pixels('#d9762b', 4),
      ...pixels('#3fc93a', 3),
      ...pixels('#b52fc4', 2),
    ])
    expect(picture.map(({ name }) => name)).toEqual(['blue', 'orange', 'green'])
    expect(matchesColor(picture, 'orange')).toBe(true)
    expect(matchesColor(picture, 'pink')).toBe(false)
  })

  it('leaves out a speck of colour', () => {
    const picture = mainColors([...pixels('#2f7fd6', 30), ...pixels('#d9762b', 1)])
    expect(picture.map(({ name }) => name)).toEqual(['blue'])
  })

  it('counts a grey picture with some colour as both', () => {
    const picture = mainColors([...pixels('#808080', 9), ...pixels('#e01020', 1)])
    expect(picture.map(({ name }) => name)).toEqual(['grey', 'red'])
  })

  it('reads black, white and a transparent picture as grey', () => {
    for (const picture of [pixels('#000000'), pixels('#ffffff'), [0, 0, 0, 0]])
      expect(mainColors(picture).map(({ name }) => name)).toEqual(['grey'])
  })

  it('names the colour its pixels voted for, where their average rounds into the next one', () => {
    const picture = mainColors([...pixels('#228aad'), ...pixels('#2d383d')])
    expect(picture[0].name).toBe('blue')
    expect(mainColors(pixels(picture[0].hex))[0].name).toBe('cyan')
    expect(matchesColor(picture, 'blue')).toBe(true)
  })
})

const matching = (color: CustomColor, pictures: CustomColor[]) =>
  pictures.filter((picture) => matchesColor(mainColors(pixels(picture)), color))

describe('matchesColor with a colour of the user', () => {
  it('takes pictures near it in hue and brightness, across the end of the wheel too', () => {
    expect(matching('#8b4513', ['#7a4a20', '#ff8c1a', '#13458b'])).toEqual(['#7a4a20'])
    expect(matching('#e01020', ['#e02010', '#e01040', '#10e020'])).toEqual(['#e02010', '#e01040'])
  })

  it('tells very dark colours apart, but not tints of black too faint to see', () => {
    expect(matching('#1e0000', ['#1c0202', '#00001e'])).toEqual(['#1c0202'])
    expect(matching('#000000', ['#0c0a12', '#00001e'])).toEqual(['#0c0a12'])
  })

  it('keeps white, black and colours apart', () => {
    expect(matching('#ffffff', ['#f0f0f0', '#101010', '#ff2020'])).toEqual(['#f0f0f0'])
    expect(matching('#000000', ['#f0f0f0', '#101010', '#202060'])).toEqual(['#101010'])
  })
})
