import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { THEME_OPTIONS, type SystemThemePalette } from '@wallpaperx/contracts/theme'
// oxlint-disable-next-line local/no-server-deep-imports -- the palettes as the app reads them
import { parseHyprlandTheme } from '../../main/services/system-theme/providers/hyprland'
// oxlint-disable-next-line local/no-server-deep-imports -- the palettes as the app reads them
import { parseOmarchyTheme } from '../../main/services/system-theme/providers/omarchy'
import { contrast, layer, parseColor, type Color } from './contrast'
import {
  PAGE_VEIL,
  WALLPAPER_OPACITY,
  pageLimit,
  readableAlpha,
  readableTheme,
  type ThemeTokens,
} from './readable-theme'

// Every theme's text on every surface it can sit on, the way the classes in the components draw
// it, with nothing, a white and a black wallpaper behind the page. WCAG AAA:
// 7 for text, 4.5 for large titles, 3 for icons and control outlines.

const css = readFileSync(path.resolve(import.meta.dirname, '../styles/global.css'), 'utf8')

/** The variables one block of the stylesheet sets, such as `.steam` or `@theme inline`. */
function declared(opener: string): ThemeTokens {
  const start = css.indexOf(`\n${opener} {`)
  expect(start, `${opener} is in global.css`).toBeGreaterThan(-1)
  const body = css.slice(start, css.indexOf('\n}', start))
  return Object.fromEntries(
    Array.from(body.matchAll(/--([\w-]+):\s*([^;]+);/g), ([, name, value]) => [name, value]),
  )
}

const shared = declared(':root')
const utilities = declared('@theme inline')
const builtIn = (name: string): ThemeTokens => ({ ...shared, ...declared(`.${name}`) })

const cssName = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

/** A theme as the app shows it with the system's `palette` over the built-in `scheme`. */
function systemTheme(scheme: 'light' | 'dark', palette: SystemThemePalette | null): ThemeTokens {
  expect(palette).not.toBeNull()
  const tokens = { ...builtIn(scheme) }
  for (const [key, value] of Object.entries(palette ?? {}))
    if (value !== undefined) tokens[cssName(key)] = value
  return { ...tokens, ...readableTheme(tokens) }
}

const themes: Record<string, () => ThemeTokens> = {
  ...Object.fromEntries(
    THEME_OPTIONS.filter(({ value }) => value !== 'system').map(({ value }) => [
      value,
      () => builtIn(value),
    ]),
  ),
  // The palette in the report this check was written for: Omarchy's Tokyo Night
  'omarchy tokyo night': () =>
    systemTheme(
      'dark',
      parseOmarchyTheme(`
accent = "#7aa2f7"
selection = "#292e42"
muted = "#414868"
background = "#1a1b26"
dark_background = "#13141c"
lighter_background = "#24283b"
foreground = "#a9b1d6"
dark_foreground = "#565f89"
bright_foreground = "#c0caf5"
red = "#f7768e"
yellow = "#e0af68"
green = "#9ece6a"
`),
    ),
  'omarchy light': () =>
    systemTheme(
      'light',
      parseOmarchyTheme(`
accent = "#205ea6"
selection = "#cecdc3"
muted = "#b7b5ac"
background = "#fffcf0"
lighter_background = "#f2f0e5"
foreground = "#100f0f"
red = "#d14d41"
yellow = "#d0a215"
green = "#879a39"
`),
    ),
  // Hardly any contrast of its own
  'omarchy dim': () =>
    systemTheme(
      'dark',
      parseOmarchyTheme(`
accent = "#303030"
muted = "#202020"
background = "#101010"
foreground = "#303030"
red = "#401010"
`),
    ),
  // The old format, whose color0 is a surface on the other side of the text
  'omarchy legacy light': () =>
    systemTheme(
      'light',
      parseOmarchyTheme(`
background = "#eff1f5"
foreground = "#4c4f69"
accent = "#1e66f5"
selection_background = "#dc8a78"
selection_foreground = "#eff1f5"
color0 = "#5c5f77"
color1 = "#d20f39"
color2 = "#40a02b"
color3 = "#df8e1d"
color7 = "#acb0be"
color8 = "#6c6f85"
`),
    ),
  hyprland: () =>
    systemTheme(
      'dark',
      parseHyprlandTheme(`
local colors = {
  background = "302270",
  surface = "3a2b80",
  surface_alt = "4c39a0",
  border = "9368bf",
  accent = "898efa",
  foreground = "86f3f5",
}
`),
    ),
  'hyprland borders only': () =>
    systemTheme(
      'dark',
      parseHyprlandTheme(`
general {
    col.active_border = rgba(33ccffee) rgba(00ff99ee) 45deg
    col.inactive_border = rgba(595959aa)
}
`),
    ),
  // Breeze, in the forms the KDE reader gives
  'kde breeze light': () =>
    systemTheme('light', {
      background: 'rgb(239 240 241)',
      foreground: 'rgb(35 38 41)',
      card: 'rgb(255 255 255)',
      cardForeground: 'rgb(35 38 41)',
      primary: 'rgb(61 174 233)',
      primaryForeground: 'rgb(255 255 255)',
      secondary: 'rgb(252 252 252)',
      secondaryForeground: 'rgb(35 38 41)',
      muted: 'rgb(227 229 231)',
      mutedForeground: 'rgb(112 125 138)',
      accent: 'rgb(61 174 233)',
      accentForeground: 'rgb(255 255 255)',
      destructive: 'rgb(218 68 83)',
      border: 'rgb(112 125 138)',
      input: 'rgb(255 255 255)',
      success: 'rgb(39 174 96)',
      warning: 'rgb(246 116 0)',
      ring: 'rgb(61 174 233)',
    }),
  'kde breeze dark': () =>
    systemTheme('dark', {
      background: 'rgb(42 46 50)',
      foreground: 'rgb(252 252 252)',
      card: 'rgb(27 30 32)',
      cardForeground: 'rgb(252 252 252)',
      primary: 'rgb(61 174 233)',
      primaryForeground: 'rgb(252 252 252)',
      secondary: 'rgb(49 54 59)',
      secondaryForeground: 'rgb(252 252 252)',
      muted: 'rgb(49 54 59)',
      mutedForeground: 'rgb(161 169 177)',
      accent: 'rgb(61 174 233)',
      accentForeground: 'rgb(252 252 252)',
      destructive: 'rgb(218 68 83)',
      border: 'rgb(161 169 177)',
      input: 'rgb(27 30 32)',
      success: 'rgb(39 174 96)',
      warning: 'rgb(246 116 0)',
      ring: 'rgb(61 174 233)',
    }),
  'cosmic dark': () =>
    systemTheme('dark', {
      background: 'color(srgb 0.106 0.106 0.106 / 1.0)',
      foreground: 'color(srgb 0.905 0.905 0.905 / 1.0)',
      card: 'color(srgb 0.153 0.153 0.153 / 1.0)',
      cardForeground: 'color(srgb 0.770 0.770 0.770 / 1.0)',
      primary: 'color(srgb 0.388 0.816 0.875 / 1.0)',
      primaryForeground: 'color(srgb 0.0 0.0 0.0 / 1.0)',
      secondary: 'color(srgb 0.204 0.204 0.204 / 1.0)',
      secondaryForeground: 'color(srgb 0.830 0.830 0.830 / 1.0)',
      muted: 'color(srgb 0.18 0.18 0.18 / 1.0)',
      mutedForeground: 'color(srgb 0.830 0.830 0.830 / 0.5)',
      accent: 'color(srgb 0.310 0.653 0.700 / 1.0)',
      accentForeground: 'color(srgb 0.0 0.0 0.0 / 1.0)',
      destructive: 'color(srgb 0.992 0.631 0.627 / 1.0)',
      border: 'color(srgb 0.905 0.905 0.905 / 0.2)',
      input: 'color(srgb 0.18 0.18 0.18 / 1.0)',
      success: 'color(srgb 0.573 0.812 0.612 / 1.0)',
      warning: 'color(srgb 0.969 0.878 0.384 / 1.0)',
      ring: 'color(srgb 0.388 0.816 0.875 / 1.0)',
    }),
  ...Object.fromEntries(
    (['light', 'dark'] as const).flatMap((scheme) =>
      ['color(srgb 0.21 0.52 0.89)', 'color(srgb 1 1 0.2)', 'color(srgb 0.1 0 0.3)'].map(
        (accent) => [
          `${scheme} with the portal's ${accent}`,
          () => systemTheme(scheme, { primary: accent, accent, ring: accent }),
        ],
      ),
    ),
  ),
}

const WHITE: Color = { r: 1, g: 1, b: 1, alpha: 1 }
const BLACK: Color = { r: 0, g: 0, b: 0, alpha: 1 }
const VIVID = ['#ffff00', '#00ffff', '#ff0000', '#0000ff', '#00ff00', '#ff00ff'].map((hex) =>
  parseColor(hex)!,
)

/** How solid one of the see-through utilities in global.css is. */
const solidity = (utility: string) => {
  const body = css.slice(css.indexOf(`@utility ${utility} {`))
  const [, part, percent] = body.match(/background:[^;]*?(?:\/ ([\d.]+)\)|(\d+)%, transparent)/)!
  return part === undefined ? Number(percent) / 100 : Number(part)
}

/** Each pair of text and surface in `theme` that is under its limit. */
function unreadable(theme: ThemeTokens, fieldFill: number): string[] {
  const resolve = (name: string): Color => {
    let value = theme[name]
    for (let depth = 0; depth < 8 && value?.includes('var('); depth++)
      value = value.replace(/var\(--([\w-]+)\)/g, (_, inner: string) => theme[inner])
    const color = value === undefined ? null : parseColor(value)
    if (color === null) throw new Error(`--${name} is ${value}`)
    return color
  }
  // As Tailwind finds the variable of `text-primary` or `border-input`
  const utility = (kind: 'text' | 'border', name: string) => {
    const [, variable] = (
      utilities[`${kind}-color-${name}`] ??
      utilities[`color-${name}`] ??
      ''
    ).match(/^var\(--([\w-]+)\)$/)!
    return resolve(variable)
  }
  const on = (name: string, below: Color, opacity = 1) => layer(resolve(name), below, opacity)

  const background = resolve('background')
  // As WallpaperBackground stacks them: the picture, the veil, and the limit blended over both
  const limit = pageLimit(background)
  const edge = parseColor(limit.color)!
  const blend = limit.blend === 'darken' ? Math.min : Math.max
  const page = (picture: Color): Color => {
    const drawn = layer(background, layer(picture, background, WALLPAPER_OPACITY), PAGE_VEIL)
    return {
      r: blend(drawn.r, edge.r),
      g: blend(drawn.g, edge.g),
      b: blend(drawn.b, edge.b),
      alpha: 1,
    }
  }
  const pictures = [WHITE, BLACK, ...VIVID]
  const pages: [string, Color][] = [
    ['the page', background],
    ...pictures.map((picture, i): [string, Color] => [`the page over picture ${i}`, page(picture)]),
  ]
  const solid = ['card', 'popover', 'muted', 'secondary'].map((name): [string, Color] => [
    name,
    on(name, background),
  ])
  const glass = pages.map(([name, color]): [string, Color] => [
    `glass on ${name}`,
    layer(background, color, solidity('glass')),
  ])
  const bars = [WHITE, BLACK].map((picture, i): [string, Color] => [
    `a bar over picture ${i}`,
    layer(background, picture, solidity('glass-bar')),
  ])
  const menus = [WHITE, BLACK].map((picture, i): [string, Color] => [
    `a menu over picture ${i}`,
    on('popover', picture, 0.95),
  ])
  const surfaces = [...pages, ...solid, ...glass, ...bars, ...menus]

  const failures: string[] = []
  const check = (what: string, color: Color, where: string, surface: Color, minimum: number) => {
    const ratio = contrast(layer(color, surface), surface)
    if (ratio < minimum) failures.push(`${what} on ${where}: ${ratio.toFixed(2)}, not ${minimum}`)
  }

  for (const [where, surface] of surfaces) {
    for (const name of [
      'foreground',
      'muted-foreground',
      'primary',
      'destructive',
      'success',
      'warning',
    ])
      check(`text-${name}`, utility('text', name), where, surface, 7)
    // An alert or an error is its own colour on a tint of it
    for (const name of ['primary', 'destructive', 'success', 'warning'])
      check(`text-${name}`, utility('text', name), `its tint, ${where}`, on(name, surface, 0.1), 7)
    // A hovered or picked row
    for (const [name, opacity] of [
      ['foreground', 0.05],
      ['foreground', 0.1],
      ['accent', 0.4],
      ['accent', 0.6],
      ['accent', 1],
      ['primary', 0.1],
    ] as const)
      check(
        'text-foreground',
        utility('text', 'foreground'),
        `${name} ${opacity}, ${where}`,
        on(name, surface, opacity),
        7,
      )
    for (const opacity of [0.5, 1])
      check(
        'text-accent-foreground',
        utility('text', 'accent-foreground'),
        `accent ${opacity}, ${where}`,
        on('accent', surface, opacity),
        7,
      )
    // In a field, and its placeholder
    for (const name of ['foreground', 'muted-foreground'])
      check(
        `text-${name}`,
        utility('text', name),
        `a field, ${where}`,
        on('input', surface, fieldFill),
        7,
      )
    for (const name of ['input', 'ring'])
      check(`border-${name}`, utility('border', name), where, surface, 3)
  }

  for (const [name, hovered] of [
    ['primary', 0.9],
    ['secondary', 0.8],
    ['destructive', 0.9],
  ] as const)
    for (const opacity of [1, hovered])
      check(
        `text-${name}-foreground`,
        utility('text', `${name}-foreground`),
        `${name} ${opacity}`,
        on(name, background, opacity),
        7,
      )
  check('text-card-foreground', utility('text', 'card-foreground'), 'card', solid[0][1], 7)
  check('text-popover-foreground', utility('text', 'popover-foreground'), 'popover', solid[1][1], 7)
  check('text-background', background, 'a tooltip', utility('text', 'foreground'), 7)
  return failures
}

describe('every theme is readable', () => {
  it.each(Object.keys(themes))('%s', (name) => {
    // `dark:bg-input/30` is for a page with the `dark` class, which Steam's has not
    const fieldFill = /dark|dim|tokyo|hyprland/.test(name) ? 0.3 : 0
    expect(unreadable(themes[name](), fieldFill)).toEqual([])
  })
})

describe('the wallpaper behind a page', () => {
  const alphaOn = (background: string, ...picture: Color[]) =>
    readableAlpha(
      parseColor(background)!,
      picture.flatMap(({ r, g, b }) => [r, g, b, 1].map((channel) => channel * 255)),
    ).map((alpha) => alpha / 255)

  it('is as strong as ever when it is as dark, or as light, as the page', () => {
    expect(alphaOn('#1a1b26', BLACK, parseColor('#241038')!)).toEqual([1, 1])
    expect(alphaOn('#fafafa', WHITE)).toEqual([1])
  })

  it('is hardly dimmed beside a light in it, which is dimmed the most', () => {
    const [night, dusk, lamp] = alphaOn('#1a1b26', BLACK, parseColor('#404058')!, WHITE)
    expect(night).toBeGreaterThan(0.9)
    expect(dusk).toBeGreaterThan(lamp)
    expect(dusk).toBeLessThan(night)
  })

  it('stays inside the limit, and still shows, when it is all on the other side', () => {
    for (const [hex, picture] of [
      ['#1a1b26', WHITE],
      ['#fafafa', BLACK],
    ] as const) {
      const background = parseColor(hex)!
      const [alpha] = alphaOn(hex, picture)
      expect(alpha).toBeGreaterThan(0.3)
      const page = layer(
        background,
        layer(picture, background, alpha * WALLPAPER_OPACITY),
        PAGE_VEIL,
      )
      const edge = parseColor(pageLimit(background).color)!
      expect(contrast(page, background)).toBeLessThan(contrast(edge, background) * 1.01)
    }
  })
})
