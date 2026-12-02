import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { APP_PAGE_ROUTES, WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import { PROVIDER_IDS } from '@wallpaperx/contracts/provider'
import { PROPERTY_CONTROL_TYPES } from '@wallpaperx/contracts/wallpaper'
import {
  parseWallpaperKey,
  steamWallpaperKey,
  wallpaperKey,
} from '@wallpaperx/contracts/utils/wallpaper-key'
import { pageFromArgv, pageFromLaunchData } from '../../src/main/utils/launch'
import { isNewerVersion, stripVersionPrefix } from '../../src/main/utils/version'
import { listProperties, parseProjectProperties } from '../../src/main/utils/wallpaper-properties'
import { params } from '../helpers/arbitraries'

// Pure rules the rest of the app leans on, checked over generated input.

// ── Wallpaper keys ─────────────────────────────────────────────────────────

const segment = fc
  .string({ unit: 'grapheme', minLength: 1, maxLength: 10 })
  .filter((value) => !value.includes('/') && value !== '.' && value !== '..')
const STEAM_PARENTS = [
  `steamapps/workshop/content/${WALLPAPER_ENGINE_APP_ID}`,
  'steamapps/common/wallpaper_engine/assets/presets',
]

describe('wallpaper keys', () => {
  it('parse back to the provider and id they were made from, colons in the id included', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PROVIDER_IDS), fc.string({ minLength: 1 }), (provider, id) => {
        expect(parseWallpaperKey(wallpaperKey(provider, id))).toEqual({ provider, id })
      }),
      params(200),
    )
  })

  it('name no provider for an unknown prefix, no colon, or no id', () => {
    fc.assert(
      fc.property(
        fc
          .string()
          .filter(
            (prefix) =>
              !prefix.includes(':') && !(PROVIDER_IDS as readonly string[]).includes(prefix),
          ),
        fc.string(),
        fc.constantFrom(...PROVIDER_IDS),
        (prefix, id, provider) => {
          expect(parseWallpaperKey(`${prefix}:${id}`)).toBeNull()
          expect(parseWallpaperKey(prefix)).toBeNull()
          expect(parseWallpaperKey(`${provider}:`)).toBeNull()
        },
      ),
      params(200),
    )
  })

  it('key a Steam folder by its last segment, wherever the library is and however it is spelled', () => {
    fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 4 }),
        fc.constantFrom(...STEAM_PARENTS),
        segment,
        fc.constantFrom('/', '//'),
        fc.constantFrom('', '/'),
        (root, parent, id, slash, trailing) => {
          const folder = `/${[...root, parent].join(slash)}${slash}${id}${trailing}`
          expect(steamWallpaperKey(folder)).toBe(`steam:${id}`)
        },
      ),
      params(200),
    )
  })

  it('key nothing for a relative path, a dot segment, or a folder outside the two Steam folders', () => {
    fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 3 }),
        fc.constantFrom(...STEAM_PARENTS),
        segment,
        fc.integer({ min: 0, max: 5 }),
        fc.constantFrom('.', '..'),
        (root, parent, id, at, dot) => {
          const parts = [...root, parent, id]
          expect(steamWallpaperKey(parts.join('/'))).toBeNull()
          const dotted = parts.toSpliced(Math.min(at, parts.length - 1), 0, dot)
          expect(steamWallpaperKey(`/${dotted.join('/')}`)).toBeNull()
          expect(steamWallpaperKey(`/${[...root, `${parent}x`, id].join('/')}`)).toBeNull()
          expect(steamWallpaperKey(`/${[...root, parent].join('/')}`)).toBeNull()
        },
      ),
      params(200),
    )
  })
})

// ── Versions ───────────────────────────────────────────────────────────────

const version = fc.record({
  parts: fc.array(fc.nat(30), { minLength: 1, maxLength: 4 }),
  v: fc.boolean(),
  pre: fc.option(fc.nat(9), { nil: undefined }),
})
type Version = typeof version extends fc.Arbitrary<infer T> ? T : never
const text = ({ parts, v, pre }: Version) =>
  `${v ? 'v' : ''}${parts.join('.')}${pre === undefined ? '' : `-beta.${pre}`}`

/** -1, 0 or 1: numbers part by part, missing parts as 0, then a release above its pre-releases. */
const order = (a: Version, b: Version) => {
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const diff = (a.parts[i] ?? 0) - (b.parts[i] ?? 0)
    if (diff !== 0) return Math.sign(diff)
  }
  const aPre = a.pre !== undefined
  const bPre = b.pre !== undefined
  return aPre === bPre ? 0 : aPre ? -1 : 1
}

describe('versions', () => {
  it('rank by their numbers, then a release above its pre-releases, with or without a v', () => {
    fc.assert(
      fc.property(version, version, (a, b) => {
        expect(isNewerVersion(text(a), text(b))).toBe(order(a, b) > 0)
        expect(isNewerVersion(text(a), text(a))).toBe(false)
        expect(stripVersionPrefix(text(a))).toBe(text({ ...a, v: false }))
      }),
      params(300),
    )
  })

  it('never call either of two versions newer when one does not parse', () => {
    fc.assert(
      fc.property(version, fc.constantFrom('', 'latest', '1..2', '1.x.0', 'v'), (a, junk) => {
        expect(isNewerVersion(text(a), junk)).toBe(false)
        expect(isNewerVersion(junk, text(a))).toBe(false)
      }),
      params(100),
    )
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
          const project = { general: { properties: Object.fromEntries(entries) } }
          const listed = parseProjectProperties(project)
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
      fc.property(fc.jsonValue(), (project) => {
        expect(Array.isArray(parseProjectProperties(project))).toBe(true)
      }),
      params(300),
    )
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), property, { maxKeys: 4 }),
        fc.boolean(),
        async (properties, written) => {
          const folder = fs.mkdtempSync(path.join(tmp, 'wallpaper-'))
          const project = { general: { properties } }
          if (written) fs.writeFileSync(path.join(folder, 'project.json'), JSON.stringify(project))
          expect(await listProperties(folder)).toEqual(
            written ? parseProjectProperties(JSON.parse(JSON.stringify(project))) : [],
          )
        },
      ),
      params(30),
    )
  })
})

// ── Opening a page from the command line ───────────────────────────────────

const PAGES = Object.keys(APP_PAGE_ROUTES).filter(
  (page): page is keyof typeof APP_PAGE_ROUTES => page in APP_PAGE_ROUTES,
)
const otherArg = fc.oneof(
  fc.constantFrom(
    '--no-sandbox',
    '--enable-logging',
    '--v=1',
    'library',
    '--pages',
    '--page-size=3',
  ),
  fc.string({ maxLength: 8 }).filter((arg) => arg !== '--' && !arg.startsWith('--page')),
)

describe('--page', () => {
  it('opens the first known page named before --, in either spelling', () => {
    fc.assert(
      fc.property(
        fc.array(otherArg, { maxLength: 4 }),
        fc.constantFrom(...PAGES),
        fc.boolean(),
        fc.array(
          fc.oneof(
            otherArg,
            fc.constantFrom(...PAGES).map((page) => `--page=${page}`),
          ),
          {
            maxLength: 3,
          },
        ),
        (before, page, joined, after) => {
          const named = joined ? [`--page=${page}`] : ['--page', page]
          expect(pageFromArgv([...before, ...named, ...after])).toBe(page)
          expect(pageFromArgv([...before, '--', ...named])).toBeUndefined()
          expect(pageFromArgv([...before, '--page=nowhere', ...named])).toBe(page)
          expect(pageFromLaunchData({ page })).toBe(page)
        },
      ),
      params(200),
    )
  })

  it('opens nothing for anything that is not a known page', () => {
    fc.assert(
      fc.property(fc.anything(), fc.string(), (data, name) => {
        fc.pre(!(PAGES as string[]).includes(name))
        expect(pageFromLaunchData(data)).toBe(
          typeof data === 'object' &&
            data !== null &&
            'page' in data &&
            (PAGES as unknown[]).includes(data.page)
            ? data.page
            : undefined,
        )
        expect(pageFromArgv(['--page', name])).toBeUndefined()
        expect(pageFromArgv([`--page=${name}`])).toBeUndefined()
      }),
      params(200),
    )
  })
})
