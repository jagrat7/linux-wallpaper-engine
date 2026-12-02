import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { bootApp, type TestApp } from '../helpers/app'
import { hex6, params, timeout } from '../helpers/arbitraries'
import { createTestEnv } from '../helpers/test-env'

// The system theme service on a Hyprland desktop, reading theme files
// fast-check writes into a test HOME, with the fake desktop portal answering or
// missing. Each property writes the files, asks for the theme, and compares it
// with what the documented reading rules give.

const env = createTestEnv({ desktop: 'Hyprland' })
const loadTheme = async (of: TestApp) => (await of.load('systemTheme')).systemThemeService
let app: TestApp
let service: Awaited<ReturnType<typeof loadTheme>>

beforeAll(async () => {
  app = await bootApp(env)
  service = await loadTheme(app)
})
afterAll(async () => {
  service.stopWatching()
  await app.quit()
  env.dispose()
})

const at = (relative: string) => path.join(env.home, relative)
const FILES = {
  omarchyColors: at('.local/state/omarchy/current/theme/colors.toml'),
  omarchyColorsOld: at('.config/omarchy/current/theme/colors.toml'),
  omarchyLua: at('.local/state/omarchy/current/theme/hyprland.lua'),
  hyprlandLua: at('.config/hypr/hyprland.lua'),
  hyprlandConf: at('.config/hypr/hyprland.conf'),
}

/** Writes `files` and removes every other theme file. */
const writeThemeFiles = (files: Partial<Record<string, string>>) => {
  fs.rmSync(at('.local/state/omarchy'), { recursive: true, force: true })
  fs.rmSync(at('.config/omarchy'), { recursive: true, force: true })
  fs.rmSync(at('.config/hypr'), { recursive: true, force: true })
  for (const [name, text] of Object.entries(files)) {
    if (text === undefined) continue
    const file = name in FILES ? FILES[name as keyof typeof FILES] : at(name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
}

/** Dark when the color's relative luminance is under one half. */
const schemeOf = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i + 1, i + 3), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? 'dark' : 'light'
}

// ── Omarchy ────────────────────────────────────────────────────────────────

const OMARCHY_KEYS = [
  'background',
  'foreground',
  'accent',
  'blue',
  'color0',
  'color1',
  'color2',
  'color3',
  'color4',
  'color7',
  'color8',
  'color15',
  'red',
  'green',
  'yellow',
  'muted',
  'selection',
  'selection_foreground',
  'lighter_background',
] as const
type OmarchyColors = Partial<Record<(typeof OMARCHY_KEYS)[number], string>>

const omarchyColors: fc.Arbitrary<OmarchyColors> = fc.record(
  Object.fromEntries(OMARCHY_KEYS.map((key) => [key, hex6.map((hex) => `#${hex}`)])) as Record<
    (typeof OMARCHY_KEYS)[number],
    fc.Arbitrary<string>
  >,
  { requiredKeys: [] },
)

/** A colors.toml with `colors`, formatted as people write them, among lines that must be ignored. */
const omarchyToml = (colors: OmarchyColors) =>
  fc
    .tuple(
      fc.array(fc.tuple(fc.constantFrom('"', "'"), fc.constantFrom('', '  ', '\t'), fc.boolean()), {
        minLength: OMARCHY_KEYS.length,
        maxLength: OMARCHY_KEYS.length,
      }),
      fc.shuffledSubarray(
        ['# background = "#000000"', 'name = "Not a color"', 'cursor = "#12345"', '[extra]', ''],
        { minLength: 0 },
      ),
    )
    .map(([styles, ignored]) =>
      [
        ...ignored,
        ...Object.entries(colors).map(([key, value], index) => {
          const [quote, indent, upper] = styles[index]
          return `${indent}${key} = ${quote}${upper ? value.toUpperCase() : value}${quote}`
        }),
      ].join('\n'),
    )

/** The palette tokens Omarchy's colors give, as the Omarchy reader documents them. */
const omarchyPalette = (colors: OmarchyColors) => {
  const c = Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, v])) as OmarchyColors
  if (c.background === undefined || c.foreground === undefined) return null
  const primary = c.accent ?? c.blue ?? c.color4
  return {
    background: c.background,
    foreground: c.foreground,
    card: c.lighter_background ?? c.color0 ?? c.background,
    primary,
    accent: c.selection ?? primary,
    accentForeground: c.selection_foreground ?? c.color15 ?? c.foreground,
    mutedForeground: c.muted ?? c.color7 ?? c.color8 ?? c.foreground,
    destructive: c.red ?? c.color1,
    success: c.green ?? c.color2,
    warning: c.yellow ?? c.color3,
    border: c.muted ?? c.color8,
  }
}

const pick = (palette: Record<string, string> | null, keys: readonly string[]) =>
  palette === null
    ? null
    : Object.fromEntries(
        keys.flatMap((key) => (palette[key] === undefined ? [] : [[key, palette[key]]])),
      )

const definedOnly = (palette: Record<string, string | undefined> | null) =>
  palette === null
    ? null
    : Object.fromEntries(Object.entries(palette).filter(([, value]) => value !== undefined))

it(
  "reads an Omarchy theme's colors.toml into the palette",
  async () => {
    await fc.assert(
      fc.asyncProperty(
        omarchyColors.chain((colors) => omarchyToml(colors).map((toml) => ({ colors, toml }))),
        fc.boolean(),
        async ({ colors, toml }, old) => {
          writeThemeFiles({ [old ? 'omarchyColorsOld' : 'omarchyColors']: toml })
          const theme = await service.getTheme()
          const expected = omarchyPalette(colors)
          const lower = (palette: Record<string, string> | null) =>
            palette &&
            Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, v.toLowerCase()]))

          expect(lower(pick(theme.palette, Object.keys(expected ?? { background: '' })))).toEqual(
            lower(expected === null ? null : (definedOnly(expected) as Record<string, string>)),
          )
          expect(theme.scheme).toBe(expected ? schemeOf(expected.background) : 'dark')
        },
      ),
      params(30),
    )
  },
  timeout(20_000),
)

// ── Hyprland ───────────────────────────────────────────────────────────────

const HYPR_KEYS = ['background', 'foreground', 'accent', 'border'] as const
type HyprColors = Partial<Record<(typeof HYPR_KEYS)[number], string>>

/** A color as hyprland.conf may write it. */
const hyprColor = (hex: string) =>
  fc.constantFrom(`rgba(${hex}ff)`, `rgb(${hex})`, `#${hex}`, `"${hex}"`)

const hyprConfig = fc
  .record(
    Object.fromEntries(HYPR_KEYS.map((key) => [key, hex6])) as Record<
      (typeof HYPR_KEYS)[number],
      fc.Arbitrary<string>
    >,
    { requiredKeys: [] },
  )
  .chain((colors: HyprColors) =>
    fc
      .tuple(
        fc.tuple(...HYPR_KEYS.map((key) => hyprColor(colors[key] ?? '000000'))),
        // Where the colors live: in hyprland.conf, or a file it sources
        fc.constantFrom('inline', './colors.conf', '~/.config/hypr/theme/colors.conf'),
        // Each color through a variable of its own first
        fc.boolean(),
      )
      .map(([written, where, indirect]) => {
        const lines = HYPR_KEYS.flatMap((key, index) => {
          if (colors[key] === undefined) return []
          return indirect
            ? [`$raw_${key} = ${written[index]}`, `$${key} = $raw_${key}`]
            : [`$${key} = ${written[index]}`]
        })
        const block = ['# $background = rgb(000000)', '-- $accent = rgb(ffffff)', ...lines].join(
          '\n',
        )
        const files: Record<string, string> = {}
        if (where === 'inline') {
          files.hyprlandConf = `monitor = , preferred, auto, 1\n${block}\ngeneral {\n  gaps_in = 5\n}\n`
        } else {
          const sourced = where.replace(/^~\//, '').replace(/^\.\//, '.config/hypr/')
          files[sourced] = block
          files.hyprlandConf = `source = ${where}\nmonitor = , preferred, auto, 1\n`
        }
        return { colors, files }
      }),
  )

it(
  "reads hyprland.conf's colors through sourced files and variables",
  async () => {
    await fc.assert(
      fc.asyncProperty(hyprConfig, async ({ colors, files }) => {
        writeThemeFiles(files)
        const theme = await service.getTheme()
        const hex = (value: string | undefined) => (value === undefined ? undefined : `#${value}`)
        const named = Object.values(colors).some((value) => value !== undefined)

        expect(
          pick(theme.palette, ['background', 'foreground', 'primary', 'border', 'card']),
        ).toEqual(
          named
            ? definedOnly({
                background: hex(colors.background),
                foreground: hex(colors.foreground),
                primary: hex(colors.accent),
                border: hex(colors.border),
                card: hex(colors.background),
              })
            : null,
        )
      }),
      params(30),
    )
  },
  timeout(20_000),
)

// ── Which file wins ────────────────────────────────────────────────────────

const SOURCES = ['omarchyColors', 'omarchyLua', 'hyprlandLua', 'hyprlandConf'] as const

it(
  'takes the palette from the first theme source that has one, and the scheme from the portal first',
  async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          // Each source: missing, present without colors, or present with its own background
          sources: fc.tuple(...SOURCES.map(() => fc.constantFrom('missing', 'empty', 'colored'))),
          backgrounds: fc.tuple(...SOURCES.map(() => hex6)),
          portal: fc.option(
            fc.record(
              {
                scheme: fc.constantFrom('dark' as const, 'light' as const),
                accent: fc
                  .tuple(fc.nat(10), fc.nat(10), fc.nat(10))
                  .map(
                    (channels) =>
                      channels.map((channel) => channel / 10) as [number, number, number],
                  ),
              },
              { requiredKeys: ['scheme'] },
            ),
            { nil: undefined },
          ),
        }),
        async ({ sources, backgrounds, portal }) => {
          const text = (source: (typeof SOURCES)[number], background: string) =>
            source === 'omarchyColors'
              ? `background = "#${background}"\nforeground = "#eeeeee"`
              : source === 'hyprlandConf'
                ? `$background = rgb(${background})`
                : `local theme = {\n  background = "#${background}",\n}`
          const files: Record<string, string> = {}
          SOURCES.forEach((source, index) => {
            if (sources[index] === 'missing') return
            files[source] =
              sources[index] === 'colored' ? text(source, backgrounds[index]) : '-- nothing here\n'
          })
          writeThemeFiles(files)
          env.setPortal(portal)

          // Omarchy's files first; hyprland.conf only counts while hyprland.lua is missing
          const winner = SOURCES.findIndex(
            (source, index) =>
              sources[index] === 'colored' &&
              (source !== 'hyprlandConf' || sources[SOURCES.indexOf('hyprlandLua')] === 'missing'),
          )
          const background = winner < 0 ? undefined : `#${backgrounds[winner]}`

          const theme = await service.getTheme()
          expect(theme.palette?.background).toBe(background)
          expect(theme.scheme).toBe(
            portal?.scheme ?? (background === undefined ? 'dark' : schemeOf(background)),
          )
          if (portal?.accent) {
            const accent = `color(srgb ${portal.accent.join(' ')})`
            // The portal's accent fills what the theme file leaves out
            expect(theme.palette?.ring).toBeDefined()
            if (background === undefined) expect(theme.palette?.primary).toBe(accent)
          }
        },
      ),
      params(30),
    )
    env.setPortal()
  },
  timeout(20_000),
)
