import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { PROPERTY_CONTROL_TYPES, PROPERTY_LAYOUT_TYPES } from '@wallpaperx/contracts/wallpaper'
import { params } from '#test/helpers/arbitraries'
import {
  listProperties,
  parseProjectProperties,
  serializePropertyValue,
  wallpaperLanguage,
} from './wallpaper-properties'
const project = (properties: Record<string, unknown>) => ({ general: { properties } })

describe('serializePropertyValue', () => {
  it('serializes booleans as 1/0', () => {
    expect(serializePropertyValue(true)).toBe('1')
    expect(serializePropertyValue(false)).toBe('0')
  })

  it('serializes numbers and strings verbatim', () => {
    expect(serializePropertyValue(1.2)).toBe('1.2')
    expect(serializePropertyValue('0.1 0.2 0.4')).toBe('0.1 0.2 0.4')
  })
})

it('ignores malformed compound property values', () => {
  expect(serializePropertyValue({ value: 1 })).toBe('')
  expect(serializePropertyValue([1, 2])).toBe('')
})

it.each([
  ['en-GB', 'en-us'],
  ['de', 'de-de'],
  ['pt-BR', 'pt-br'],
  ['pt-PT', 'pt-pt'],
  ['es-MX', 'es-419'],
  ['es', 'es-es'],
  ['zh-CN', 'zh-chs'],
  ['zh-TW', 'zh-cht'],
  ['no', 'en-us'],
  ['nb', 'nb-no'],
  ['eu-ES', 'en-us'],
])('reads the wallpaper of a system in %s in %s', (locale, language) => {
  expect(wallpaperLanguage(locale)).toBe(language)
})

describe('parseProjectProperties', () => {
  it('returns empty array for missing or malformed projects', () => {
    expect(parseProjectProperties(null)).toEqual([])
    expect(parseProjectProperties({})).toEqual([])
    expect(parseProjectProperties({ general: { properties: 'nope' } })).toEqual([])
  })

  it('parses supported control types with metadata', () => {
    const result = parseProjectProperties(
      project({
        bloom: { type: 'bool', text: 'Bloom', value: true, order: 2 },
        barcount: {
          type: 'slider',
          text: 'Bar Count',
          value: 64,
          min: 16,
          max: 64,
          step: 1,
          order: 1,
        },
        frequency: {
          type: 'combo',
          text: 'Frequency',
          value: 2,
          order: 3,
          options: [
            { label: '16', value: 1 },
            { label: '32', value: 2 },
          ],
        },
      }),
    )

    expect(result.map((p) => p.name)).toEqual(['barcount', 'bloom', 'frequency'])
    expect(result[0]).toMatchObject({ type: 'slider', value: '64', min: 16, max: 64, step: 1 })
    expect(result[1]).toMatchObject({ type: 'bool', value: '1' })
    expect(result[2].options).toEqual([
      { label: '16', value: '1' },
      { label: '32', value: '2' },
    ])
  })

  it('skips unknown types and falls back to index for ordering', () => {
    const result = parseProjectProperties(
      project({
        later: { type: 'hologram', value: true },
        note: { index: 5, text: 'Made by hand' },
        owl: { type: 'bool', value: false, index: 2 },
        schemecolor: { type: 'color', value: '0.1 0.2 0.4', index: 1 },
      }),
    )

    expect(result.map((p) => p.name)).toEqual(['schemecolor', 'owl', 'note'])
    expect(result[0].value).toBe('0.1 0.2 0.4')
    // Without a type it is a description
    expect(result[2].type).toBe('text')
  })

  it('reads the layout around the settings, with what each entry looks like', () => {
    const result = parseProjectProperties(
      project({
        clock: { type: 'group', text: 'Clock', order: 1 },
        tip: { type: 'text', text: '**Hi**', alerttype: 'warning', condition: 'a.value', order: 2 },
        plain: { type: 'text', text: 'Hi', alerttype: 'none', order: 3 },
        logo: { type: 'image', image: 'assets/logo.png', alignment: 'fit', url: 'x', order: 4 },
        line: { type: 'divider', style: 'wave', hue: 0.4, order: 5 },
        odd: { type: 'divider', style: 'unheard of', order: 6 },
        end: { type: 'groupend', order: 7 },
      }),
      { wallpaperPath: '/wall' },
    )

    expect(result.map(({ type }) => type)).toEqual([
      'group',
      'text',
      'text',
      'image',
      'divider',
      'divider',
      'groupend',
    ])
    expect(result[1]).toMatchObject({ text: '**Hi**', alert: 'warning', condition: 'a.value' })
    expect(result[2].alert).toBeUndefined()
    expect(result[3]).toMatchObject({ image: '/wall/assets/logo.png', fit: true, url: 'x' })
    expect(result[4]).toMatchObject({ divider: 'wave', hue: 0.4 })
    expect(result[5].divider).toBe('fade')
  })

  it.each([
    '../secret.png',
    'assets/../../secret.png',
    '/etc/logo.png',
    'assets/page.html',
    'assets//logo.png',
    'other/logo.png',
    'https://example.com/assets/logo.png',
  ])('takes no image from outside the assets folder: %s', (image) => {
    const result = parseProjectProperties(project({ logo: { type: 'image', image } }), {
      wallpaperPath: '/wall',
    })
    expect(result[0].image).toBeUndefined()
  })

  it('ignores what a wallpaper says a shortcut opens', () => {
    const value = JSON.stringify({ type: 'cmd', path: 'rm -rf ~' })
    const result = parseProjectProperties(project({ go: { type: 'usershortcut', value } }))
    expect(result[0]).toMatchObject({ type: 'usershortcut', value: '' })
  })

  it.each(['file', 'directory', 'scenetexture'])('takes no %s of the user’s from it', (type) => {
    const read = (value: string) =>
      parseProjectProperties(project({ own: { type, value } }))[0].value
    expect(read('/home/me/.ssh')).toBe('')
    expect(read('images/a.png')).toBe('images/a.png')
  })

  it('shows translated texts in the language asked for, then English, then as they are', () => {
    const translated = {
      general: {
        properties: {
          speed: { type: 'slider', text: 'user_speed', value: 1, order: 1 },
          style: {
            type: 'combo',
            text: 'ui_editor_properties_style',
            value: 'a',
            order: 2,
            options: [{ label: 'user_style_a', value: 'a' }],
          },
          size: { type: 'slider', text: 'user_size', value: 1, order: 3 },
        },
        localization: {
          'en-us': { user_speed: 'Speed', user_style_a: 'Round' },
          'de-de': { user_speed: 'Tempo', user_style_a: '' },
        },
      },
    }
    const texts = parseProjectProperties(translated, {
      language: 'de-de',
      words: { ui_editor_properties_style: 'Stil' },
    })
    expect(texts.map(({ text }) => text)).toEqual(['Tempo', 'Stil', 'user_size'])
    expect(texts[1].options).toEqual([{ label: 'Round', value: 'a' }])
  })

  it('uses the property name when text is missing', () => {
    const result = parseProjectProperties(project({ rain: { type: 'bool', value: false } }))
    expect(result[0].text).toBe('rain')
  })
})

// ── Wallpaper properties from project.json ─────────────────────────────────

const PICKED = ['file', 'directory', 'scenetexture']
const own = (type: string, value: string) =>
  type === 'usershortcut' || (PICKED.includes(type) && value.startsWith('/')) ? '' : value

const LAYOUT: readonly string[] = PROPERTY_LAYOUT_TYPES
const TYPES: readonly string[] = [...PROPERTY_CONTROL_TYPES, ...PROPERTY_LAYOUT_TYPES]

const propertyValue = fc.oneof(
  fc.boolean(),
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.string(),
)
const serialized = (value: unknown) =>
  typeof value === 'boolean'
    ? value
      ? '1'
      : '0'
    : typeof value === 'number' || typeof value === 'string'
      ? String(value)
      : ''

const property = fc.record(
  {
    type: fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom(...PROPERTY_CONTROL_TYPES) },
      { weight: 1, arbitrary: fc.constantFrom('text', 'group', 'scenetexture') },
    ),
    text: fc.string({ maxLength: 8 }),
    value: propertyValue,
    order: fc.integer({ min: -5, max: 50 }),
    min: fc.integer(),
  },
  { requiredKeys: ['type', 'value'] },
)

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lwe-properties-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('wallpaper properties', () => {
  it('list each setting and layout entry, by order, its value as --set-property takes it', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.stringMatching(/^[a-z][a-z0-9_]{0,9}$/), property), {
          selector: ([name]) => name,
          maxLength: 8,
        }),
        (entries) => {
          const listed = parseProjectProperties(project(Object.fromEntries(entries)))
          const expected = entries
            .filter(([, def]) => TYPES.includes(def.type))
            .map(([name, def], index) => ({ name, def, index }))
            .toSorted(
              (a, b) =>
                (a.def.order ?? Number.MAX_SAFE_INTEGER) -
                  (b.def.order ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
            )
          expect(
            listed.map(({ name, type, text: label, value }) => ({
              name,
              type,
              text: label,
              value,
            })),
          ).toEqual(
            expected.map(({ name, def }) => ({
              name,
              type: def.type,
              text: def.text ?? (LAYOUT.includes(def.type) ? '' : name),
              value: own(def.type, serialized(def.value)),
            })),
          )
        },
      ),
      params(200),
    )
  })

  it('never throw on any project.json, and read one from disk as from memory', async () => {
    fc.assert(
      fc.property(fc.jsonValue(), (json) => {
        expect(Array.isArray(parseProjectProperties(json))).toBe(true)
      }),
      params(300),
    )
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), property, { maxKeys: 4 }),
        fc.boolean(),
        async (properties, written) => {
          const folder = fs.mkdtempSync(path.join(tmp, 'wallpaper-'))
          if (written) {
            fs.writeFileSync(path.join(folder, 'project.json'), JSON.stringify(project(properties)))
          }
          expect(await Effect.runPromise(listProperties(folder))).toEqual(
            written ? parseProjectProperties(JSON.parse(JSON.stringify(project(properties)))) : [],
          )
        },
      ),
      params(30),
    )
  })
})
