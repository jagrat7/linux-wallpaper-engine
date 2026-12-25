import { readFileSync } from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { BJARNEO_SOURCE, DHARMX_SOURCE } from '@wallpaperx/contracts/index-catalog'
import { params } from '#test/helpers/arbitraries'
import { parseWallpapersJson } from './bjarneo/bjarneo.utils'
import { parseWallsManifest } from './dharmx/dharmx.utils'
import {
  catalogControls,
  decodeCursor,
  encodeCursor,
  fileUrl,
  isSafeCatalogPath,
  matchesQuery,
  previewUrl,
  sortEntries,
  toRemoteItem,
  uniqueEntries,
} from './index-catalog.utils'

const fixture = (folder: string, name: string): unknown =>
  JSON.parse(readFileSync(path.join(__dirname, folder, 'fixtures', name), 'utf8'))

const dharmx = parseWallsManifest(fixture('dharmx', 'manifest.json'))
const bjarneo = parseWallpapersJson(fixture('bjarneo', 'wallpapers.json'))

const paths = (entries: typeof dharmx, query: Parameters<typeof matchesQuery>[1]) =>
  entries.filter((entry) => matchesQuery(entry, query)).map((entry) => entry.path)

describe('urls and items', () => {
  it('downloads from GitHub, or from where the catalog keeps its images', () => {
    expect(fileUrl(DHARMX_SOURCE, 'anime/a b.jpg')).toBe(
      'https://raw.githubusercontent.com/dharmx/walls/main/anime/a%20b.jpg',
    )
    expect(fileUrl(BJARNEO_SOURCE, 'dark/blue/x.jpg')).toBe(
      'https://wallpapers.hel1.your-objectstorage.com/dark/blue/x.jpg',
    )
  })

  it("uses a catalog's own preview, else a resized one", () => {
    expect(previewUrl(BJARNEO_SOURCE, bjarneo[0])).toBe(
      'https://wallpapers.hel1.your-objectstorage.com/cache/medium/dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
    )
    const resized = new URL(previewUrl(DHARMX_SOURCE, dharmx[2]))
    expect(resized.origin).toBe('https://wsrv.nl')
    expect(resized.searchParams.get('url')).toBe(
      'raw.githubusercontent.com/dharmx/walls/main/anime/a_beach_with_a_bridge_and_trees_01.jpg',
    )
    expect(resized.searchParams.get('w')).toBe('640')
  })

  it('shows an entry as an image item by its path, with the catalog as author', () => {
    expect(toRemoteItem(DHARMX_SOURCE, 'dharmx', dharmx[0])).toMatchObject({
      id: 'abstract/a_black_and_white_drawing_of_a_person_with_a_blindfold.png',
      kind: 'image',
      type: 'image',
      author: 'dharmx',
      resolution: { width: 1920, height: 1080 },
    })
  })
})

describe('matchesQuery', () => {
  it('needs every search word in the title, path, category or tags', () => {
    expect(paths(dharmx, { search: 'Beach BRIDGE' })).toEqual([
      'anime/a_beach_with_a_bridge_and_trees_01.jpg',
      'anime/a_beach_with_a_bridge_and_trees.jpg',
    ])
  })

  it('filters by category, tone and colour', () => {
    expect(paths(bjarneo, { filters: { tone: ['light'] } })).toEqual([
      'light/red/1920x1080_abstract_a_statue_of_a_woman_with_wings_and_a_plant.jpg',
    ])
    expect(paths(dharmx, { filters: { category: ['abstract'] } })).toHaveLength(2)
    expect(paths(bjarneo, { filters: { color: ['cyan'] } })).toEqual([
      'dark/cyan/1700x1202_aesthetic_neon-car2.jpg',
    ])
  })

  it("keeps images at least the filter's size, and leaves out those of unknown size", () => {
    expect(paths([...dharmx, ...bjarneo], { filters: { resolution: ['3840x2160'] } })).toEqual([
      'anime/aeb9uhrbr41a1.webp',
      'nature/a_beach_with_waves_and_cliffs.jpg',
      'dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
      'dark/orange/15360x8640_gruvbox-aj_UbuntuGnome.jpg',
    ])
    expect(
      matchesQuery(
        { path: 'a/b.png', title: 'B', tags: [] },
        { filters: { resolution: ['1920x1080'] } },
      ),
    ).toBe(false)
  })

  it('ignores filter keys it does not know', () => {
    expect(paths(dharmx, { filters: { type: ['scene'], repository: ['x'] } })).toHaveLength(
      dharmx.length,
    )
  })
})

describe('sorting and paging', () => {
  it('sorts by title or size, and keeps index order otherwise', () => {
    expect(sortEntries(bjarneo, 'resolution')[0].width).toBe(15360)
    expect(sortEntries(dharmx, 'title')[0].title).toBe('A beach with a bridge and trees')
    expect(sortEntries(dharmx, 'trend')).toBe(dharmx)
  })

  it('pages by offset, and reads the page number the Browse page sends', () => {
    expect(decodeCursor(encodeCursor(96))).toBe(96)
    expect(decodeCursor(btoa(JSON.stringify({ p: 3 })), 48)).toBe(96)
    expect(decodeCursor(undefined)).toBe(0)
    expect(decodeCursor('not base64 json')).toBe(0)
  })
})

describe('catalogControls', () => {
  it('offers only the filters the index has values for', () => {
    const keys = (entries: typeof dharmx) =>
      catalogControls(entries).filters.map((field) => field.key)
    expect(keys(dharmx)).toEqual(['category', 'resolution'])
    expect(keys(bjarneo)).toEqual(['category', 'tone', 'color', 'resolution'])
    expect(keys([])).toEqual(['resolution'])

    const tone = catalogControls(bjarneo).filters.find((field) => field.key === 'tone')
    expect(tone?.options.map((option) => option.value)).toEqual(['dark', 'light'])
  })

  it('pins every wallpaper first, then the busiest categories', () => {
    const { sections } = catalogControls(dharmx)
    expect(sections.slice(0, 3).map((section) => section.id)).toEqual([
      'all',
      'category:anime',
      'category:abstract',
    ])
    expect(sections[0].query).toEqual({ sort: 'index' })
    expect(sections[1]).toMatchObject({
      title: 'Anime',
      query: { filters: { category: ['anime'] } },
    })
    // Before the index loads, home still has the pinned section
    expect(catalogControls([]).sections.map((section) => section.id)).toEqual(['all'])
  })
})

// A segment a download can write under the library folder without leaving it or hiding
const isPlainSegment = (part: string) =>
  part !== '' && !part.startsWith('.') && !/[/\\\0]/.test(part)

describe('isSafeCatalogPath', () => {
  it.each([
    ['a/b.jpg', true],
    ['a/b.c.jpg', true],
    ['日本/夜 空.png', true],
    ['', false],
    ['/abs.jpg', false],
    ['a//b.jpg', false],
    ['a/./b.jpg', false],
    ['../b.jpg', false],
    ['a\\b.jpg', false],
    ['a/b\0.jpg', false],
    ['.meta/b.jpg.json', false],
    ['a/.b.jpg.part', false],
  ])('%s → %s', (input, safe) => {
    expect(isSafeCatalogPath(input)).toBe(safe)
  })

  // Segments near the rule's edges, and plain ones that must pass
  const plain = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 8 }).filter(isPlainSegment)
  const segment = fc.oneof(
    plain,
    fc.constantFrom('', '.', '..', '.meta', '.x.part', 'a\\b', 'a\0b', '~', ' '),
  )

  it('lets through exactly the paths of plain segments, which stay inside the folder and hide nothing', () => {
    const root = '/library/dharmx'
    fc.assert(
      fc.property(
        fc.array(segment, { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        (parts, absolute) => {
          const input = `${absolute ? '/' : ''}${parts.join('/')}`
          const isPlain = !absolute && parts.every(isPlainSegment)
          expect(isSafeCatalogPath(input)).toBe(isPlain)
          if (!isPlain) return
          const relative = path.relative(root, path.resolve(root, input))
          expect(relative).toBe(input)
          expect(relative.split('/').some((part) => part.startsWith('.'))).toBe(false)
        },
      ),
      params(300),
    )
  })
})

const entry = (file: string, title: string) => ({ path: file, title, tags: [] })

describe('uniqueEntries', () => {
  it('keeps the first entry for each path, in order', () => {
    expect(
      uniqueEntries([
        entry('anime/a.jpg', 'First'),
        entry('anime/b.jpg', 'B'),
        entry('anime/a.jpg', 'Second'),
      ]).map(({ title }) => title),
    ).toEqual(['First', 'B'])
  })
})
