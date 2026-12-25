import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { Effect } from 'effect'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { PROPERTY_CONTROL_TYPES } from '@wallpaperx/contracts/wallpaper'
import { params } from '#test/helpers/arbitraries'
import {
  listProperties,
  parseProjectProperties,
  serializePropertyValue,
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

  it('skips unsupported types and falls back to index for ordering', () => {
    const result = parseProjectProperties(
      project({
        heading: { type: 'text', value: true },
        group: { index: 5 },
        owl: { type: 'bool', value: false, index: 2 },
        schemecolor: { type: 'color', value: '0.1 0.2 0.4', index: 1 },
      }),
    )

    expect(result.map((p) => p.name)).toEqual(['schemecolor', 'owl'])
    expect(result[0].value).toBe('0.1 0.2 0.4')
  })

  it('uses the property name when text is missing', () => {
    const result = parseProjectProperties(project({ rain: { type: 'bool', value: false } }))
    expect(result[0].text).toBe('rain')
  })
})

// ── Wallpaper properties from project.json ─────────────────────────────────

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
  it('list each property with a control, by order, its value as --set-property takes it', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.stringMatching(/^[a-z][a-z0-9_]{0,9}$/), property), {
          selector: ([name]) => name,
          maxLength: 8,
        }),
        (entries) => {
          const listed = parseProjectProperties(project(Object.fromEntries(entries)))
          const expected = entries
            .filter(([, def]) => (PROPERTY_CONTROL_TYPES as readonly string[]).includes(def.type))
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
              text: def.text ?? name,
              value: serialized(def.value),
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
