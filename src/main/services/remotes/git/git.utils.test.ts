import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_GIT_REPOSITORIES } from '@wallpaperx/contracts/git'
import {
  decodeGitCursor,
  encodeGitCursor,
  gitControls,
  gitFileUrl,
  gitItemId,
  gitPreviewUrl,
  isSafeRepositoryPath,
  matchesGitQuery,
  parseGitIndex,
  parseGitItemId,
  sortGitEntries,
  toGitRemoteItem,
  type GitBrowseEntry,
} from './git.utils'

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'))

const [walls, wallpapers] = DEFAULT_GIT_REPOSITORIES
const wallsEntries = parseGitIndex('walls-manifest', fixture('walls-manifest.json'))
const wallpapersEntries = parseGitIndex('wallpapers-json', fixture('wallpapers.json'))
const browse: GitBrowseEntry[] = [
  ...wallsEntries.map((entry) => ({ repository: walls, entry })),
  ...wallpapersEntries.map((entry) => ({ repository: wallpapers, entry })),
]

describe('parseGitIndex', () => {
  it("reads dharmx/walls' manifest and leaves out its MP4s", () => {
    expect(wallsEntries.map((entry) => entry.path)).toEqual([
      'abstract/a_black_and_white_drawing_of_a_person_with_a_blindfold.png',
      'abstract/a_black_and_white_drawing_of_a_woman_in_a_black_and_white_dress.jpg',
      'anime/a_beach_with_a_bridge_and_trees_01.jpg',
      'anime/a_beach_with_a_bridge_and_trees.jpg',
      'animated/box.gif',
      'anime/aeb9uhrbr41a1.webp',
      'nature/a_beach_with_waves_and_cliffs.jpg',
    ])
    expect(wallsEntries[0]).toEqual({
      path: 'abstract/a_black_and_white_drawing_of_a_person_with_a_blindfold.png',
      title: 'A black and white drawing of a person with a blindfold',
      category: 'abstract',
      tags: ['abstract'],
      width: 1920,
      height: 1080,
      bytes: 399164,
    })
  })

  it("reads bjarneo/wallpapers' index down to what browsing needs", () => {
    expect(wallpapersEntries).toHaveLength(6)
    expect(wallpapersEntries[0]).toEqual({
      path: 'dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
      title: 'Glass Sphere 01 Glass Sphere',
      category: 'omarchy',
      tone: 'dark',
      color: 'blue',
      tags: ['dark', 'blue', 'omarchy', 'glass', 'sphere'],
      width: 10667,
      height: 6000,
      bytes: 758452,
      preview: 'cache/medium/dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
    })
  })

  it('leaves an image of unknown size out of a resolution filter', () => {
    const [entry] = parseGitIndex('walls-manifest', { files: [{ path: 'a/b.png', type: 'image' }] })
    expect(
      matchesGitQuery({ repository: walls, entry }, { filters: { resolution: ['1920x1080'] } }),
    ).toBe(false)
  })

  it('drops entries whose paths would leave the library folder', () => {
    const entries = parseGitIndex('wallpapers-json', {
      '../escape.jpg': { title: 'Escape' },
      'dark/blue/ok.jpg': { title: 'Fine', medium_path: '/etc/passwd' },
      'dark/blue/notes.txt': { title: 'Text' },
    })
    expect(entries.map((entry) => [entry.path, entry.preview])).toEqual([
      ['dark/blue/ok.jpg', undefined],
    ])
    expect(
      parseGitIndex('walls-manifest', { files: [{ path: 'a/../../b.png', type: 'image' }] }),
    ).toEqual([])
  })

  it('answers nothing for a file of the other shape', () => {
    expect(parseGitIndex('walls-manifest', fixture('wallpapers.json'))).toEqual([])
    expect(parseGitIndex('wallpapers-json', null)).toEqual([])
  })
})

describe('ids and urls', () => {
  it('round-trips a git wallpaper id', () => {
    const id = gitItemId('dharmx/walls', 'anime/a.jpg')
    expect(id).toBe('dharmx/walls/anime/a.jpg')
    expect(parseGitItemId(id)).toEqual({ slug: 'dharmx/walls', path: 'anime/a.jpg' })
    expect(parseGitItemId('dharmx/walls')).toBeNull()
    expect(parseGitItemId('dharmx/walls/../x.jpg')).toBeNull()
  })

  it('downloads from GitHub, or from where the repository keeps its images', () => {
    expect(gitFileUrl(walls, 'anime/a b.jpg')).toBe(
      'https://raw.githubusercontent.com/dharmx/walls/main/anime/a%20b.jpg',
    )
    expect(gitFileUrl(wallpapers, 'dark/blue/x.jpg')).toBe(
      'https://wallpapers.hel1.your-objectstorage.com/dark/blue/x.jpg',
    )
  })

  it("uses a repository's own preview, else a resized one", () => {
    expect(gitPreviewUrl(wallpapers, wallpapersEntries[0])).toBe(
      'https://wallpapers.hel1.your-objectstorage.com/cache/medium/dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
    )
    const resized = new URL(gitPreviewUrl(walls, wallsEntries[2]))
    expect(resized.origin).toBe('https://wsrv.nl')
    expect(resized.searchParams.get('url')).toBe(
      'raw.githubusercontent.com/dharmx/walls/main/anime/a_beach_with_a_bridge_and_trees_01.jpg',
    )
    expect(resized.searchParams.get('w')).toBe('640')
  })

  it('shows an entry as an image item by its repository', () => {
    expect(toGitRemoteItem(walls, wallsEntries[0])).toMatchObject({
      id: 'dharmx/walls/abstract/a_black_and_white_drawing_of_a_person_with_a_blindfold.png',
      kind: 'image',
      type: 'image',
      author: 'dharmx/walls',
      resolution: { width: 1920, height: 1080 },
    })
  })
})

describe('matchesGitQuery', () => {
  const paths = (query: Parameters<typeof matchesGitQuery>[1]) =>
    browse.filter((item) => matchesGitQuery(item, query)).map((item) => item.entry.path)

  it('needs every search word in the title, path, category or tags', () => {
    expect(paths({ search: 'Beach BRIDGE' })).toEqual([
      'anime/a_beach_with_a_bridge_and_trees_01.jpg',
      'anime/a_beach_with_a_bridge_and_trees.jpg',
    ])
  })

  it('filters by repository, category, tone and colour', () => {
    expect(paths({ filters: { repository: ['bjarneo/wallpapers'], tone: ['light'] } })).toEqual([
      'light/red/1920x1080_abstract_a_statue_of_a_woman_with_wings_and_a_plant.jpg',
    ])
    expect(paths({ filters: { category: ['abstract'] } })).toHaveLength(3)
    expect(paths({ filters: { color: ['cyan'] } })).toEqual([
      'dark/cyan/1700x1202_aesthetic_neon-car2.jpg',
    ])
  })

  it("keeps images at least the filter's size", () => {
    const large = paths({ filters: { resolution: ['3840x2160'] } })
    expect(large).toEqual([
      'anime/aeb9uhrbr41a1.webp',
      'nature/a_beach_with_waves_and_cliffs.jpg',
      'dark/blue/10667x6000_omarchy_glass-sphere__01-glass-sphere.jpg',
      'dark/orange/15360x8640_gruvbox-aj_UbuntuGnome.jpg',
    ])
  })

  it("reads the Browse page's Steam tags and type, and ignores keys it does not know", () => {
    expect(paths({ filters: { tags: ['Nature'] } })).toEqual([
      'nature/a_beach_with_waves_and_cliffs.jpg',
    ])
    expect(paths({ filters: { type: ['scene'] } })).toEqual([])
    expect(paths({ filters: { type: ['image'], ageRating: ['g'] } })).toHaveLength(browse.length)
  })
})

describe('sorting and paging', () => {
  it('sorts by title or size, and keeps index order otherwise', () => {
    expect(sortGitEntries(browse, 'resolution')[0].entry.width).toBe(15360)
    expect(sortGitEntries(browse, 'title')[0].entry.title).toBe('A beach with a bridge and trees')
    expect(sortGitEntries(browse, 'trend')).toBe(browse)
  })

  it('pages by offset, and reads the page number the Browse page sends', () => {
    expect(decodeGitCursor(encodeGitCursor(96))).toBe(96)
    expect(decodeGitCursor(btoa(JSON.stringify({ p: 3 })), 48)).toBe(96)
    expect(decodeGitCursor(undefined)).toBe(0)
    expect(decodeGitCursor('not base64 json')).toBe(0)
  })
})

describe('gitControls', () => {
  const controls = gitControls(
    DEFAULT_GIT_REPOSITORIES,
    new Map([
      [walls.slug, wallsEntries],
      [wallpapers.slug, wallpapersEntries],
    ]),
  )

  it('offers filters from what the indexes hold', () => {
    const options = Object.fromEntries(
      controls.filters.map((field) => [field.key, field.options.map((o) => o.value)]),
    )
    expect(options.repository).toEqual(['dharmx/walls', 'bjarneo/wallpapers'])
    expect(options.tone).toEqual(['dark', 'light'])
    expect(options.category).toContain('anime')
    expect(options.category).toContain('gruvbox-aj')
  })

  it('makes each repository a home section, then the busiest categories', () => {
    expect(controls.sections.slice(0, 3).map((section) => section.id)).toEqual([
      'repository:dharmx/walls',
      'repository:bjarneo/wallpapers',
      'category:abstract',
    ])
    expect(controls.sections[0].query).toEqual({
      sort: 'index',
      filters: { repository: ['dharmx/walls'] },
    })
  })

  it('leaves out filters with no options before any index has loaded', () => {
    const empty = gitControls(DEFAULT_GIT_REPOSITORIES, new Map())
    expect(empty.filters.map((field) => field.key)).toEqual(['repository', 'resolution'])
    expect(empty.sections).toHaveLength(2)
  })
})

describe('isSafeRepositoryPath', () => {
  it.each([
    ['a/b.jpg', true],
    ['', false],
    ['/abs.jpg', false],
    ['a//b.jpg', false],
    ['a/./b.jpg', false],
    ['a\\b.jpg', false],
  ])('%s → %s', (input, safe) => {
    expect(isSafeRepositoryPath(input)).toBe(safe)
  })
})
