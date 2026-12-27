import {
  WALLPAPER_COLORS,
  isCustomColor,
  type MainColor,
  type WallpaperColor,
} from '@wallpaperx/contracts/color'

const HUES = WALLPAPER_COLORS.length - 1
const GREY = HUES
// A washed-out or near-black pixel has no colour of its own, and counts a little towards grey
const MIN_SATURATION = 0.18
const MIN_VALUE = 0.12
const GREY_WEIGHT = 0.25
// A picture counts as at most this many colours, each with at least this part of the weight, not of the area: a
// small neon sign stands out more than a wide dull wall
const MAX_COLORS = 3
const MIN_SHARE = 0.1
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

const toHex = (channels: number[]): MainColor['hex'] =>
  `#${channels.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`

/**
 * The up to three colours that stand out most in `rgba`, a canvas's pixels, strongest first. Vivid pixels count
 * more than dull ones, and a colour too small to notice is left out.
 */
export function mainColors(rgba: ArrayLike<number>): MainColor[] {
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
  const total = sums.reduce((all, [weight]) => all + weight, 0)
  // Nothing to see, as in a transparent picture
  if (total === 0) return [{ name: 'grey', hex: '#000000' }]
  return sums
    .map(([weight, ...channels], index) => ({
      weight,
      channels,
      name: WALLPAPER_COLORS[index].value,
    }))
    .toSorted((a, b) => b.weight - a.weight)
    .filter(
      ({ weight, name }, place) =>
        // Most pictures have dark or washed-out parts, so grey counts only when nothing else is stronger
        place === 0 || (name !== 'grey' && weight / total >= MIN_SHARE),
    )
    .slice(0, MAX_COLORS)
    .map(({ weight, channels, name }) => ({
      name,
      hex: toHex(channels.map((sum) => sum / weight)),
    }))
}

/** Whether one of a picture's main colours counts as `color`. */
export const matchesColor = (colors: readonly MainColor[], color: WallpaperColor) =>
  colors.some((main) => isNear(main, color))

function isNear(main: MainColor, color: WallpaperColor): boolean {
  if (!isCustomColor(color)) return main.name === color
  const picture = readHex(main.hex)
  const wanted = readHex(color)
  if (Math.abs(picture.value - wanted.value) > CUSTOM_VALUE_RANGE) return false
  if (picture.hue === undefined || wanted.hue === undefined) return picture.hue === wanted.hue
  const apart = Math.abs(picture.hue - wanted.hue)
  return Math.min(apart, 1 - apart) <= CUSTOM_HUE_RANGE
}
