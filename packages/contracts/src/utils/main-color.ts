import { WALLPAPER_COLORS, type WallpaperColor } from '../color'

const HUES = WALLPAPER_COLORS.length - 1
const GREY = HUES
// A washed-out or near-black pixel has no colour of its own, and counts a little towards grey
const MIN_SATURATION = 0.18
const MIN_VALUE = 0.12
const GREY_WEIGHT = 0.25

/** The colour that stands out most in `rgba`, a canvas's pixels. Vivid pixels count more than dull ones. */
export function mainColor(rgba: ArrayLike<number>): WallpaperColor {
  const weights = WALLPAPER_COLORS.map(() => 0)
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue
    const [r, g, b] = [rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255]
    const value = Math.max(r, g, b)
    const chroma = value - Math.min(r, g, b)
    if (value < MIN_VALUE || chroma / value < MIN_SATURATION) {
      weights[GREY] += GREY_WEIGHT
      continue
    }
    const sextant =
      value === r ? (g - b) / chroma : value === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma
    const hue = Math.round((sextant / 6) * HUES)
    weights[(hue + HUES) % HUES] += chroma
  }
  const heaviest = Math.max(...weights)
  return WALLPAPER_COLORS[heaviest > 0 ? weights.indexOf(heaviest) : GREY].value
}
