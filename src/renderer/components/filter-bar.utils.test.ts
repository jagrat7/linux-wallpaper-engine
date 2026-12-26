import { describe, expect, it } from 'vite-plus/test'
import type { FilterField } from '@wallpaperx/contracts/remote'
import {
  WALLHAVEN_CATEGORY_OPTIONS,
  WALLHAVEN_COLOR_OPTIONS,
  WALLHAVEN_RATIO_OPTIONS,
} from '@wallpaperx/contracts/wallhaven'
import { AGE_RATING_OPTIONS, FILTER_TYPE_OPTIONS } from '@wallpaperx/contracts/wallpaper'
import {
  isColorField,
  pinnedOptions,
  readTypedTag,
  screenShape,
  showsOnBar,
  standaloneLabel,
  startingPins,
  unpinnedPicks,
} from './filter-bar.utils'

const steam: FilterField[] = [
  { key: 'tags', label: 'Tags', multi: true, options: [{ label: 'Nature', value: 'Nature' }] },
  { key: 'ageRating', label: 'Age rating', multi: true, options: AGE_RATING_OPTIONS },
  {
    key: 'type',
    label: 'Type',
    multi: true,
    options: FILTER_TYPE_OPTIONS.filter(({ value }) => value !== 'all' && value !== 'image'),
  },
]
const wallhaven: FilterField[] = [
  { key: 'category', label: 'Category', multi: true, options: [...WALLHAVEN_CATEGORY_OPTIONS] },
  { key: 'ratio', label: 'Aspect ratio', multi: true, options: [...WALLHAVEN_RATIO_OPTIONS] },
  {
    key: 'color',
    label: 'Colour',
    options: WALLHAVEN_COLOR_OPTIONS.map((color) => ({ ...color, swatch: `#${color.value}` })),
  },
]
const field = (fields: FilterField[], key: string) => fields.find((f) => f.key === key)!

describe('startingPins', () => {
  it("pins Steam's types, without applications", () => {
    expect(startingPins(steam)).toEqual(['type:scene', 'type:video', 'type:web'])
  })

  it("pins Wallhaven's categories", () => {
    expect(startingPins(wallhaven)).toEqual([
      'category:general',
      'category:anime',
      'category:people',
    ])
  })

  it('pins nothing before the filters are known, or when there are too many to fit', () => {
    const options = Array.from({ length: 40 }, (_, i) => ({ label: `C${i}`, value: `c${i}` }))
    expect(startingPins([])).toEqual([])
    expect(startingPins([{ key: 'category', label: 'Category', options }])).toEqual([])
  })
})

describe('pinnedOptions', () => {
  it('keeps the order they were pinned in, across filters, and skips one no longer offered', () => {
    const pins = ['ratio:21x9', 'category:gone', 'category:anime']
    expect(pinnedOptions(wallhaven, pins).map(({ option }) => option.label)).toEqual([
      '21:9',
      'Anime',
    ])
  })
})

describe('unpinnedPicks', () => {
  it('shows only what the bar does not: no pinned option and no colour', () => {
    const selected = { category: ['anime'], ratio: ['16x9'], color: ['0066cc'] }
    const picks = unpinnedPicks(wallhaven, selected, ['category:anime'])
    expect(picks.map(({ option }) => option.label)).toEqual(['16:9'])
  })

  it('still shows a picked value the filter stopped offering, pinned or not', () => {
    for (const pins of [[], ['tags:Gone']]) {
      const [pick] = unpinnedPicks(steam, { tags: ['Gone'] }, pins)
      expect(pick.option).toEqual({ label: 'Gone', value: 'Gone' })
    }
  })
})

const onBar = (fields: FilterField[], selected: Record<string, string[]>) =>
  unpinnedPicks(fields, selected, [])
    .filter(showsOnBar)
    .map(({ option }) => option.label)

describe('showsOnBar', () => {
  it('keeps what a picture is of, and leaves out the filters set once', () => {
    expect(onBar(steam, { tags: ['Nature'], ageRating: ['g'], type: ['scene'] })).toEqual([
      'Nature',
    ])
    expect(onBar(wallhaven, { category: ['anime'], ratio: ['16x9'] })).toEqual(['Anime'])
  })

  it('keeps any value its filter no longer lists, as it can only be removed there', () => {
    expect(onBar(steam, { ageRating: ['gone'] })).toEqual(['gone'])
  })
})

describe('readTypedTag', () => {
  const options = ['Anime', 'Pixel art', 'art', 'digital', 'digital art'].map((label) => ({
    label,
    value: label,
  }))
  const fields: FilterField[] = [{ key: 'tags', label: 'Tags', multi: true, options }, ...wallhaven]
  const names = (search: string) =>
    readTypedTag(search, fields)?.matches.map(({ option }) => option.label)

  it('lists the tags that start with it before those that contain it', () => {
    expect(names('#art')).toEqual(['art', 'Pixel art', 'digital art'])
    expect(names('#DIGITAL A')).toEqual(['digital art'])
    expect(names('#')).toContain('General')
  })

  it('leaves the search before it alone', () => {
    expect(readTypedTag('red car #ani', fields)).toMatchObject({ before: 'red car ', text: 'ani' })
  })

  it('is finished by a space, unless a longer tag goes on that way', () => {
    expect(readTypedTag('#anime ', fields)?.finished?.option.label).toBe('Anime')
    expect(readTypedTag('#digital ', fields)?.finished).toBeUndefined()
    expect(readTypedTag('#anime', fields)?.finished).toBeUndefined()
  })

  it('takes a # that fits no tag, or sits inside a word, as plain search', () => {
    expect(readTypedTag('#1 wallpaper', fields)).toBeUndefined()
    expect(readTypedTag('c#', fields)).toBeUndefined()
    expect(readTypedTag('#16:9', fields)).toBeUndefined()
  })
})

it('names a rating by its filter, since G alone says nothing', () => {
  const rating = field(steam, 'ageRating')
  expect(standaloneLabel({ field: rating, option: rating.options[0] })).toBe('Age rating: G')
})

it('shapes a screen like the size it stands for', () => {
  const wide = screenShape('Ultrawide 3440 x 1440')
  expect(wide.width / wide.height).toBeCloseTo(3440 / 1440, 0)
  const tall = screenShape('9x16')
  expect(tall.height).toBeGreaterThan(tall.width)
  expect(screenShape('Standard Definition')).toEqual(screenShape('1920x1080'))
  expect(screenShape('0x0')).toEqual(screenShape('1920x1080'))
})

it("draws only Wallhaven's colours as a strip", () => {
  expect([...steam, ...wallhaven].filter(isColorField).map((f) => f.key)).toEqual(['color'])
})
