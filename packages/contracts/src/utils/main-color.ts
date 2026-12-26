import { WALLPAPER_COLORS, isCustomColor, type MainColor, type WallpaperColor } from '../color'

const HUES = WALLPAPER_COLORS.length - 1
const GREY = HUES
// A washed-out or near-black pixel has no colour of its own, and counts a little towards grey
const MIN_SATURATION = 0.18
const MIN_VALUE = 0.12
const GREY_WEIGHT = 0.25
// Under this much colour, a hex near black has a hue only by rounding
const MIN_CHROMA = 0.04
// How far a picture may be from a custom colour: in hue, as a part of the wheel, and in brightness
const CUSTOM_HUE_RANGE = 20 / 360
const CUSTOM_VALUE_RANGE = 0.3

/** Channels are 0 to 1, and so is hue, as a part of the colour wheel. */
function readPixel(r: number, g: number, b: number) {
  const value = Math.max(r, g, b)
  const chroma = value - Math.min(r, g, b)
  if (chroma === 0) return { value, chroma, saturation: 0, hue: 0 }
  const sextant =
    value === r ? (g - b) / chroma : value === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma
  return { value, chroma, saturation: chroma / value, hue: (sextant / 6 + 1) % 1 }
}

/** A hex's brightness, and its hue unless it is a shade of grey. */
const readHex = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
  const { value, chroma, saturation, hue } = readPixel(r, g, b)
  const isGrey = saturation < MIN_SATURATION || chroma < MIN_CHROMA
  return { value, hue: isGrey ? undefined : hue }
}

/** The colour that stands out most in `rgba`, a canvas's pixels. Vivid pixels count more than dull ones. */
export function mainColor(rgba: ArrayLike<number>): MainColor {
  // For each of the library's colours: its weight, and the weighted sum of its pixels
  const sums = WALLPAPER_COLORS.map(() => [0, 0, 0, 0])
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue
    const { value, chroma, saturation, hue } = readPixel(
      rgba[i] / 255,
      rgba[i + 1] / 255,
      rgba[i + 2] / 255,
    )
    const isGrey = value < MIN_VALUE || saturation < MIN_SATURATION
    const weight = isGrey ? GREY_WEIGHT : chroma
    const sum = sums[isGrey ? GREY : Math.round(hue * HUES) % HUES]
    sum[0] += weight
    for (let channel = 0; channel < 3; channel++) sum[channel + 1] += weight * rgba[i + channel]
  }
  const heaviest = Math.max(...sums.map(([weight]) => weight))
  const index = heaviest > 0 ? sums.findIndex(([weight]) => weight === heaviest) : GREY
  const [weight, ...channels] = sums[index]
  const hex = channels.map((sum) =>
    Math.round(weight > 0 ? sum / weight : 0)
      .toString(16)
      .padStart(2, '0'),
  )
  return { name: WALLPAPER_COLORS[index].value, hex: `#${hex.join('')}` }
}

/** Whether a picture whose main colour is `main` counts as `color`. */
export function matchesColor(main: MainColor, color: WallpaperColor): boolean {
  if (!isCustomColor(color)) return main.name === color
  const picture = readHex(main.hex)
  const wanted = readHex(color)
  if (Math.abs(picture.value - wanted.value) > CUSTOM_VALUE_RANGE) return false
  if (picture.hue === undefined || wanted.hue === undefined) return picture.hue === wanted.hue
  const apart = Math.abs(picture.hue - wanted.hue)
  return Math.min(apart, 1 - apart) <= CUSTOM_HUE_RANGE
}
