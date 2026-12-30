import {
  contrast,
  layer,
  luminance,
  movedUntil,
  parseColor,
  opposite,
  strongestOn,
  toHex,
  type Color,
} from '@/lib/contrast'

/** WCAG AAA for normal text, quiet text and placeholders included. */
const TEXT = 7
/** WCAG's limit for icons and the outlines of controls. */
const OUTLINE = 3
/** Main text keeps this much more contrast than quiet text has to have, so the two differ. */
const MAIN_TEXT = TEXT * 1.18
/** Corrected colours are rounded to hex, and the browser rounds what it blends. */
const ROUNDING = 1.015
/** A tint over a coloured wallpaper is a little further off than one over the page's own colour. */
const TINTS = 1.02

/** How strongly the blurred wallpaper is drawn behind a page, at most. */
export const WALLPAPER_OPACITY = 0.4
/** How much of the page's colour is laid over it again. */
export const PAGE_VEIL = 0.3
/** How far a wallpaper may take the page from its own colour, towards white or black. */
const ROOM = 0.1

/** The theme's tokens, by CSS name without the dashes, such as `muted-foreground`. */
export type ThemeTokens = Record<string, string>

/** The tokens `readableTheme` reads. */
export const THEME_TOKENS = [
  'background',
  'foreground',
  'muted',
  'muted-foreground',
  'success',
  'warning',
  'input',
  'ring',
  ...['card', 'popover', 'primary', 'secondary', 'accent', 'destructive'].flatMap((name) => [
    name,
    `${name}-foreground`,
  ]),
]

/** The page's colour at the furthest a wallpaper may take it. Text is corrected for this one too. */
const pageEdge = (background: Color) => layer(strongestOn(background), background, ROOM)

/** What `wallpaperOpacity` takes for a picture that could not be read: it may hold anything. */
export const UNKNOWN_PICTURE: readonly Color[] = [
  { r: 1, g: 1, b: 1, alpha: 1 },
  { r: 0, g: 0, b: 0, alpha: 1 },
]

/** The colours in `rgba`, a canvas's pixels, as the page's background shows them: half as saturated. */
export function pictureColors(rgba: ArrayLike<number>): Color[] {
  return Array.from({ length: Math.floor(rgba.length / 4) }, (_, index) => {
    const [r, g, b, alpha] = [0, 1, 2, 3].map((at) => rgba[index * 4 + at] / 255)
    const grey = 0.213 * r + 0.715 * g + 0.072 * b
    const halfway = (channel: number) => (channel + grey) / 2
    return { r: halfway(r), g: halfway(g), b: halfway(b), alpha }
  })
}

/**
 * The most a blurred wallpaper can be drawn behind the page with its text still readable, for the
 * colours in `picture`. A picture that is no trouble gets `WALLPAPER_OPACITY`.
 */
export function wallpaperOpacity(background: Color, picture: readonly Color[]): number {
  const edge = luminance(pageEdge(background))
  const dark = strongestOn(background).r === 1
  const readable = (opacity: number) =>
    picture.every((color) => {
      const page = luminance(layer(background, layer(color, background, opacity), PAGE_VEIL))
      return dark ? page <= edge : page >= edge
    })
  if (readable(WALLPAPER_OPACITY)) return WALLPAPER_OPACITY
  let [low, high] = [0, WALLPAPER_OPACITY]
  for (let step = 0; step < 8; step++) {
    const middle = (low + high) / 2
    if (readable(middle)) low = middle
    else high = middle
  }
  return low
}

const readableOn =
  (minimum: number, ...on: Color[]) =>
  (color: Color) =>
    on.every((below) => contrast(color, below) >= minimum * ROUNDING)

/**
 * The tokens that have to change for every text in the theme to be readable on every surface it
 * can sit on, with any wallpaper behind the page. A colour that is readable already is left
 * alone; one that is not moves in lightness only, and only as far as it has to.
 */
export function readableTheme(tokens: ThemeTokens): ThemeTokens {
  const changed: ThemeTokens = {}
  const set = (name: string, color: Color, before?: Color) => {
    if (!before || toHex(color) !== toHex(before) || before.alpha < 1) changed[name] = toHex(color)
    return color
  }
  const read = (name: string) => parseColor(tokens[name] ?? '')

  const given = read('background')
  if (!given) return {}
  const strongest = strongestOn(given)
  /** Whether the strongest text there is has room to spare on `surface`, for quiet text too. */
  const holdsText = (surface: Color) => contrast(strongest, surface) >= MAIN_TEXT * 1.05
  const end = opposite(strongest)
  const background = set(
    'background',
    movedUntil(given, end, (color) => holdsText(pageEdge(color))),
    given,
  )
  const edge = pageEdge(background)

  const surface = (name: string) => {
    const own = read(name)
    if (!own) return background
    const solid = layer(own, background)
    return set(name, movedUntil(solid, end, holdsText), solid)
  }
  const card = surface('card')
  const popover = surface('popover')
  const secondary = surface('secondary')
  const input = read('input') ?? background
  // Where text sits: the page, with and without a wallpaper, and everything drawn on it
  const surfaces = [background, edge, card, popover, surface('muted'), secondary]
  // A field is filled only in dark themes, with `dark:bg-input/30`
  const fields =
    strongest.r === 1
      ? [...surfaces, ...surfaces.map((color) => layer(input, color, 0.3))]
      : surfaces

  /** `name` moved towards the readable end until it `passes`. */
  const ink = (name: string, passes: (color: Color) => boolean, from = read(name), to = name) => {
    const own = from ?? strongest
    const solid = layer(own, background)
    return set(to, movedUntil(solid, strongest, passes), to === name ? own : undefined)
  }

  const isMainText = (color: Color) =>
    readableOn(MAIN_TEXT, ...fields)(color) &&
    // A hovered or picked row is a tint of the text's own colour
    surfaces.every((below) => readableOn(TEXT, layer(color, below, 0.1))(color))
  const foreground = ink('foreground', isMainText)
  for (const name of ['card', 'popover', 'secondary']) ink(`${name}-foreground`, isMainText)

  // Hovered and picked rows, which hold main text as often as their own
  const ownAccent = layer(read('accent') ?? background, background)
  const accent = set('accent', movedUntil(ownAccent, end, readableOn(TEXT, foreground)), ownAccent)

  // System themes often give a border's colour, or the main text's, as the one for quiet text
  const quiet = read('muted-foreground')
  const isQuieter =
    quiet && contrast(layer(quiet, background), background) * 1.1 < contrast(foreground, background)
  ink(
    'muted-foreground',
    readableOn(TEXT, ...fields),
    isQuieter ? quiet : layer(foreground, background, 0.5),
  )

  ink(
    'accent-foreground',
    readableOn(TEXT, accent, ...surfaces.map((color) => layer(accent, color, 0.5))),
  )

  // A filled button, at rest and hovered. A mid tone no text is readable on moves away from its text
  const fills = ['primary', 'destructive'].map((name) => {
    const own = layer(read(name) ?? foreground, background)
    const text = read(`${name}-foreground`)
    const states = (fill: Color) => [fill, layer(fill, background, 0.9)]
    const best = strongestOn(own)
    const fill = set(
      name,
      movedUntil(own, opposite(best), (color) => readableOn(TEXT, ...states(color))(best)),
      own,
    )
    set(
      `${name}-foreground`,
      movedUntil(text ? layer(text, background) : best, best, readableOn(TEXT, ...states(fill))),
      text ?? undefined,
    )
    return [name, fill] as const
  })

  // A colour that is drawn as text, also on a tint of itself. The fill keeps the theme's own
  const others = ['success', 'warning'].map((name) => [name, read(name) ?? foreground] as const)
  for (const [name, own] of [...fills, ...others])
    ink(
      name,
      readableOn(TEXT * TINTS, ...surfaces.flatMap((color) => [color, layer(own, color, 0.1)])),
      own,
      `${name}-text`,
    )

  ink('input', readableOn(OUTLINE, ...surfaces), layer(input, background), 'input-border')
  ink('ring', readableOn(OUTLINE, ...surfaces))
  return changed
}
