import { WALLPAPER_COLORS, isCustomColor, type CustomColor, type WallpaperColor } from '../color'

const HUES = WALLPAPER_COLORS.length - 1
const GREY = HUES
// A washed-out or near-black pixel has no colour of its own, and counts a little towards grey
const MIN_SATURATION = 0.18
const MIN_VALUE = 0.12
const GREY_WEIGHT = 0.25
// How far a picture may be from a custom colour: in hue, as a part of the wheel, and in brightness
const CUSTOM_HUE_RANGE = 20 / 360
const CUSTOM_VALUE_RANGE = 0.3

/** Hue as a part of the colour wheel, undefined for a pixel with no colour of its own. Channels are 0 to 1. */
function readPixel(r: number, g: number, b: number) {
  const value = Math.max(r, g, b)
  const chroma = value - Math.min(r, g, b)
  if (value < MIN_VALUE || chroma / value < MIN_SATURATION) return { value, chroma }
  const sextant =
    value === r ? (g - b) / chroma : value === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma
  return { value, chroma, hue: (sextant / 6 + 1) % 1 }
}

const colorIndex = (hue: number | undefined) =>
  hue === undefined ? GREY : Math.round(hue * HUES) % HUES

const readHex = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
  return readPixel(r, g, b)
}

/** The colour that stands out most in `rgba`, a canvas's pixels. Vivid pixels count more than dull ones. */
export function mainColor(rgba: ArrayLike<number>): CustomColor {
  // For each of the library's colours: its weight, and the weighted sum of its pixels
  const sums = WALLPAPER_COLORS.map(() => [0, 0, 0, 0])
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue
    const { hue, chroma } = readPixel(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255)
    const weight = hue === undefined ? GREY_WEIGHT : chroma
    const sum = sums[colorIndex(hue)]
    sum[0] += weight
    for (let channel = 0; channel < 3; channel++) sum[channel + 1] += weight * rgba[i + channel]
  }
  const [weight, ...channels] = sums.reduce((heaviest, sum) =>
    sum[0] > heaviest[0] ? sum : heaviest,
  )
  const hex = channels.map((sum) =>
    Math.round(weight > 0 ? sum / weight : 0)
      .toString(16)
      .padStart(2, '0'),
  )
  return `#${hex.join('')}`
}

/** Whether a picture whose main colour is `main` counts as `color`. */
export function matchesColor(main: CustomColor, color: WallpaperColor): boolean {
  const picture = readHex(main)
  if (!isCustomColor(color)) return WALLPAPER_COLORS[colorIndex(picture.hue)].value === color
  const wanted = readHex(color)
  if (Math.abs(picture.value - wanted.value) > CUSTOM_VALUE_RANGE) return false
  if (picture.hue === undefined || wanted.hue === undefined) return picture.hue === wanted.hue
  const apart = Math.abs(picture.hue - wanted.hue)
  return Math.min(apart, 1 - apart) <= CUSTOM_HUE_RANGE
}
