import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { TestClock } from 'effect/testing'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import type { ThemeScheme } from '@wallpaperx/contracts/theme'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { hex6, params, timeout } from '#test/helpers/arbitraries'
import { waitFor } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { SystemThemeService } from './system-theme'
import type { SystemThemePlatform } from './system-theme.interface'
import { WATCH_DEBOUNCE_MS } from './system-theme.utils'

// The system theme service on a Hyprland desktop, reading theme files
// fast-check writes into a test HOME, with the fake desktop portal answering or
// missing. Each property writes the files, asks for the theme, and compares it
// with what the documented reading rules give.

const env = createTestEnv({ desktop: 'Hyprland' })
let app: TestApp
let service: SystemThemeService['Service']

beforeAll(async () => {
  app = await bootApp(env)
  service = app.service(SystemThemeService)
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

const at = (relative: string) => path.join(env.home, relative)
const FILES = new Map([
  ['omarchyColors', at('.local/state/omarchy/current/theme/colors.toml')],
  ['omarchyColorsOld', at('.config/omarchy/current/theme/colors.toml')],
  ['omarchyLua', at('.local/state/omarchy/current/theme/hyprland.lua')],
  ['hyprlandLua', at('.config/hypr/hyprland.lua')],
  ['hyprlandConf', at('.config/hypr/hyprland.conf')],
])

/** Writes `files` and removes every other theme file. */
const writeThemeFiles = (files: Partial<Record<string, string>>) => {
  fs.rmSync(at('.local/state/omarchy'), { recursive: true, force: true })
  fs.rmSync(at('.config/omarchy'), { recursive: true, force: true })
  fs.rmSync(at('.config/hypr'), { recursive: true, force: true })
  for (const [name, text] of Object.entries(files)) {
    if (text === undefined) continue
    const file = FILES.get(name) ?? at(name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
}

/** How Omarchy tells light from dark by a background: light over half of all it could add up to. */
const omarchySchemeOf = (hex: string) =>
  [1, 3, 5].reduce((sum, i) => sum + Number.parseInt(hex.slice(i, i + 2), 16), 0) > 382
    ? 'light'
    : 'dark'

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

const omarchyColors: fc.Arbitrary<OmarchyColors> = fc
  .uniqueArray(fc.tuple(fc.constantFrom(...OMARCHY_KEYS), hex6), { selector: ([key]) => key })
  .map((entries) => Object.fromEntries(entries.map(([key, hex]) => [key, `#${hex}`])))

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

const definedOnly = (
  palette: Record<string, string | undefined> | null,
): Record<string, string> | null =>
  palette === null
    ? null
    : Object.fromEntries(
        Object.entries(palette).flatMap(([key, value]) =>
          value === undefined ? [] : [[key, value] as const],
        ),
      )

const lower = (palette: Record<string, string> | null) =>
  palette && Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, v.toLowerCase()]))

const hash = (value: string | undefined) => (value === undefined ? undefined : `#${value}`)

it(
  "reads an Omarchy theme's colors.toml into the palette",
  async () => {
    await fc.assert(
      fc.asyncProperty(
        omarchyColors.chain((colors) => omarchyToml(colors).map((toml) => ({ colors, toml }))),
        fc.boolean(),
        async ({ colors, toml }, old) => {
          writeThemeFiles({ [old ? 'omarchyColorsOld' : 'omarchyColors']: toml })
          const theme = await app.run(service.getTheme({ fresh: true }))
          const expected = omarchyPalette(colors)
          expect(lower(pick(theme.palette, Object.keys(expected ?? { background: '' })))).toEqual(
            lower(definedOnly(expected)),
          )
          expect(theme.scheme).toBe(colors.background ? omarchySchemeOf(colors.background) : 'dark')
        },
      ),
      params(30),
    )
  },
  timeout(20_000),
)

it(
  'reads light or dark as Omarchy does, while the portal still gives the last theme’s',
  async () => {
    const lightMode = path.join(path.dirname(FILES.get('omarchyColors')!), 'light.mode')
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          mode: fc.option(fc.constantFrom('light', 'dark')),
          themeType: fc.option(fc.constantFrom('light', 'dark')),
          lightMode: fc.boolean(),
          background: hex6,
        }),
        fc.constantFrom('light' as const, 'dark' as const),
        async (theme, scheme) => {
          env.setPortal({ scheme })
          writeThemeFiles({
            omarchyColors: [
              ...(theme.mode ? [`mode = "${theme.mode}"`] : []),
              ...(theme.themeType ? [`theme_type = "${theme.themeType}"`] : []),
              `background = "#${theme.background}"`,
              'foreground = "#808080"',
            ].join('\n'),
          })
          if (theme.lightMode) fs.writeFileSync(lightMode, '')
          const byFiles = theme.lightMode ? 'light' : omarchySchemeOf(`#${theme.background}`)
          expect((await app.run(service.getTheme({ fresh: true }))).scheme).toBe(
            theme.mode ?? theme.themeType ?? byFiles,
          )
        },
      ),
      params(30),
    )
    env.setPortal()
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
  .uniqueArray(fc.tuple(fc.constantFrom(...HYPR_KEYS), hex6), { selector: ([key]) => key })
  .map((entries): HyprColors => Object.fromEntries(entries))
  .chain((colors) =>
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
        const theme = await app.run(service.getTheme({ fresh: true }))
        const named = Object.values(colors).some((value) => value !== undefined)

        expect(
          pick(theme.palette, ['background', 'foreground', 'primary', 'border', 'card']),
        ).toEqual(
          named
            ? definedOnly({
                background: hash(colors.background),
                foreground: hash(colors.foreground),
                primary: hash(colors.accent),
                border: hash(colors.border),
                card: hash(colors.background),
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
  'takes the palette from the first theme source that has one, and the scheme from Omarchy’s colors, then the portal',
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
                  .map(([r, g, b]): [number, number, number] => [r / 10, g / 10, b / 10]),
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

          const theme = await app.run(service.getTheme({ fresh: true }))
          expect(theme.palette?.background).toBe(background)
          expect(theme.scheme).toBe(
            sources[0] === 'colored'
              ? omarchySchemeOf(`#${backgrounds[0]}`)
              : (portal?.scheme ?? (background === undefined ? 'dark' : schemeOf(background))),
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

const colors = (background: string) => `background = "${background}"\nforeground = "#eeeeee"`

const schemeIn = async (of: TestApp) =>
  (await of.run(of.service(SystemThemeService).getTheme({ fresh: true }))).scheme

// Regression: #272 review, leftover Omarchy files overrode the portal on a plain Hyprland
it('goes by the portal outside an Omarchy session, whatever Omarchy’s files left behind say', async () => {
  writeThemeFiles({ omarchyColors: `mode = "dark"\n${colors('#101010')}` })
  env.setPortal({ scheme: 'light' })
  expect(await schemeIn(app)).toBe('dark')

  delete process.env.OMARCHY_PATH
  const plain = await bootApp(env)
  try {
    expect(await schemeIn(plain)).toBe('light')
  } finally {
    await plain.quit()
    process.env.OMARCHY_PATH = env.vars.OMARCHY_PATH
    env.setPortal()
  }
})

const testPlatform = (initial: ThemeScheme) => {
  let scheme = initial
  const listeners = new Set<() => void>()
  const platform: SystemThemePlatform = {
    readScheme: () => scheme,
    subscribe(onChange) {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
  }
  const switchTo = (next: ThemeScheme) => {
    scheme = next
    listeners.forEach((onChange) => onChange())
  }
  return { platform, switchTo, listening: () => listeners.size }
}

it('announces a scheme the platform switches to, and watches only the platform it was given last', async () => {
  writeThemeFiles({})
  env.setPortal()
  const first = testPlatform('dark')
  const second = testPlatform('dark')
  await app.run(service.configurePlatform(first.platform))
  expect((await app.run(service.getTheme({ fresh: true }))).scheme).toBe('dark')

  const announced: string[] = []
  const stop = onInvalidate(app.runtime, (key) => announced.push(key))
  const announcements = () => announced.filter((key) => key === 'settings.systemTheme').length
  try {
    first.switchTo('light')
    await waitFor(announcements, (count) => count === 1)
    expect((await app.run(service.getTheme({ fresh: true }))).scheme).toBe('light')

    await app.run(service.configurePlatform(second.platform))
    await waitFor(
      () => [first.listening(), second.listening()],
      ([old, current]) => old === 0 && current === 1,
    )
    second.switchTo('dark')
    await waitFor(announcements, (count) => count === 2)
    expect((await app.run(service.getTheme({ fresh: true }))).scheme).toBe('dark')
  } finally {
    stop()
  }
})

it(
  'reads the theme files again once their writes stop for the debounce, on a clock the test moves',
  async () => {
    writeThemeFiles({ omarchyColors: colors('#101010') })
    const clocked = await bootApp(env, { layer: TestClock.layer() })
    const announced: string[] = []
    const stop = onInvalidate(clocked.runtime, (key) => announced.push(key))
    try {
      const theme = clocked.service(SystemThemeService)
      expect((await clocked.run(theme.getTheme({ fresh: true }))).palette?.background).toBe(
        '#101010',
      )

      fs.writeFileSync(FILES.get('omarchyColors')!, colors('#f0f0f0'))
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(announced).toEqual([])

      await waitFor(
        async () => {
          await clocked.run(TestClock.adjust(WATCH_DEBOUNCE_MS))
          return announced
        },
        (keys) => keys.length > 0,
      )
      expect(announced).toEqual(['settings.systemTheme'])
      expect((await clocked.run(theme.getTheme({ fresh: true }))).palette?.background).toBe(
        '#f0f0f0',
      )
    } finally {
      stop()
      await clocked.quit()
    }
  },
  timeout(10_000),
)
