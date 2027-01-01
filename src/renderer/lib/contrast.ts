/** An sRGB colour; every channel and the alpha are 0 to 1. */
export type Color = { r: number; g: number; b: number; alpha: number }
type Oklch = { l: number; c: number; h: number; alpha: number }

const clamp = (value: number) => Math.min(1, Math.max(0, value))
const toLinear = (channel: number) =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
const fromLinear = (channel: number) =>
  channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055

function toOklch({ r, g, b, alpha }: Color): Oklch {
  const [red, green, blue] = [r, g, b].map(toLinear)
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: Math.hypot(a, bb),
    h: Math.atan2(bb, a),
    alpha,
  }
}

function oklchToLinear({ l, c, h }: Oklch): number[] {
  const a = c * Math.cos(h)
  const b = c * Math.sin(h)
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ]
}

function fromOklch(color: Oklch): Color {
  const [r, g, b] = oklchToLinear(color).map((channel) => clamp(fromLinear(clamp(channel))))
  return { r, g, b, alpha: color.alpha }
}

const number = (text: string, whole = 1) =>
  text.endsWith('%') ? (Number.parseFloat(text) / 100) * whole : Number.parseFloat(text)

/**
 * Reads the CSS colours the theme tokens are written in: hex, `rgb()`, `color(srgb …)`, `oklch()`
 * and `color-mix(in oklch, a N%, b)`. Null for anything else, such as an unresolved `var()`.
 */
export function parseColor(css: string): Color | null {
  const text = css.trim()
  const hex = text.match(/^#([\da-f]{6})([\da-f]{2})?$/i)
  if (hex) {
    const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(hex[1].slice(at, at + 2), 16) / 255)
    return { r, g, b, alpha: hex[2] ? Number.parseInt(hex[2], 16) / 255 : 1 }
  }

  const mix = text.match(/^color-mix\(in oklch,\s*(.+?)\s+([\d.]+)%,\s*(.+)\)$/)
  if (mix) {
    const [first, second] = [parseColor(mix[1]), parseColor(mix[3])]
    if (!first || !second) return null
    const [a, b] = [toOklch(first), toOklch(second)]
    const share = 1 - Number(mix[2]) / 100
    const between = (from: number, to: number) => from + (to - from) * share
    // The shorter way around the hue circle; a grey has no hue of its own
    const turn = Math.atan2(Math.sin(b.h - a.h), Math.cos(b.h - a.h))
    const h = a.c < 1e-4 ? b.h : b.c < 1e-4 ? a.h : a.h + turn * share
    return fromOklch({
      l: between(a.l, b.l),
      c: between(a.c, b.c),
      h,
      alpha: between(a.alpha, b.alpha),
    })
  }

  const call = text.match(/^(rgba?|oklch|color)\((?:srgb\s+)?([^()]+)\)$/)
  if (!call) return null
  const [first, second, third, last = '1'] = call[2].split(/[\s,/]+/).filter(Boolean)
  if (third === undefined) return null
  const alpha = number(last)
  const color =
    call[1] === 'oklch'
      ? fromOklch({
          l: number(first),
          c: number(second, 0.4),
          h: (number(third) * Math.PI) / 180,
          alpha,
        })
      : call[1] === 'color'
        ? { r: number(first), g: number(second), b: number(third), alpha }
        : {
            r: number(first, 255) / 255,
            g: number(second, 255) / 255,
            b: number(third, 255) / 255,
            alpha,
          }
  return Object.values(color).every(Number.isFinite) ? color : null
}

export const toHex = ({ r, g, b }: Color) =>
  `#${[r, g, b]
    .map((channel) =>
      Math.round(clamp(channel) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`

/** What shows with `top` drawn at `opacity` over the solid colour `below`, as the browser blends it. */
export function layer(top: Color, below: Color, opacity = 1): Color {
  const share = top.alpha * opacity
  const blend = (from: number, to: number) => from + (to - from) * share
  return {
    r: blend(below.r, top.r),
    g: blend(below.g, top.g),
    b: blend(below.b, top.b),
    alpha: 1,
  }
}

/** WCAG relative luminance, 0 for black to 1 for white. */
export const luminance = ({ r, g, b }: Color) =>
  0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)

/** The WCAG contrast ratio of two solid colours, 1 to 21. */
export function contrast(a: Color, b: Color): number {
  const [low, high] = [luminance(a), luminance(b)].toSorted((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const WHITE: Color = { r: 1, g: 1, b: 1, alpha: 1 }
const BLACK: Color = { r: 0, g: 0, b: 0, alpha: 1 }

/** White or black, whichever reads better on `surface`. */
export const strongestOn = (surface: Color): Color =>
  contrast(WHITE, surface) >= contrast(BLACK, surface) ? WHITE : BLACK

/** The other one of white and black. */
export const opposite = (strongest: Color): Color => (strongest.r === 1 ? BLACK : WHITE)

/** `color` at another OKLCH lightness, with less chroma where the screen has no such colour. */
function atLightness(color: Color, l: number): Color {
  const { c, h } = toOklch(color)
  const shows = (chroma: number) =>
    oklchToLinear({ l, c: chroma, h, alpha: 1 }).every((v) => v >= -1e-4 && v <= 1.0001)
  let [low, high] = [0, c]
  if (shows(c)) low = c
  else
    for (let step = 0; step < 16; step++) {
      const middle = (low + high) / 2
      if (shows(middle)) low = middle
      else high = middle
    }
  return fromOklch({ l, c: low, h, alpha: 1 })
}

/**
 * `color` itself when it `passes`, or else the nearest lightness of it towards `end` that does, so
 * a theme keeps its hues. `end` when none does.
 */
export function movedUntil(color: Color, end: Color, passes: (color: Color) => boolean): Color {
  if (passes(color)) return color
  let [failing, passing] = [toOklch(color).l, toOklch(end).l]
  if (!passes(atLightness(color, passing))) return end
  for (let step = 0; step < 16; step++) {
    const middle = (failing + passing) / 2
    if (passes(atLightness(color, middle))) passing = middle
    else failing = middle
  }
  return atLightness(color, passing)
}
