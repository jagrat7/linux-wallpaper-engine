import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import {
  AGE_RATING_VALUES,
  AGE_RATINGS,
  WALLPAPER_TYPE_OPTIONS,
} from '@wallpaperx/contracts/wallpaper'
import { WORKSHOP_RESOLUTION_OPTIONS } from '@wallpaperx/contracts/workshop'
import { params, timeout } from '#test/helpers/arbitraries'
import {
  buildSteamFilterCombinations,
  mapSteamItems,
  parseSteamResolution,
  toSteamResolutionTag,
} from './steam.utils'

/** How many values an axis adds to the product: one when nothing is picked. */
const count = (axis: unknown[]) => Math.max(axis.length, 1)

const sorted = (combinations: string[][]) =>
  combinations.map((tags) => tags.toSorted()).toSorted((a, b) => a.join().localeCompare(b.join()))

describe('buildSteamFilterCombinations', () => {
  it('combines multi-select filter axes with required category tags', () => {
    const combinations = buildSteamFilterCombinations({
      category: ['Wallpaper'],
      type: ['scene'],
      ageRating: ['g', 'pg13'],
      tags: ['Nature'],
      resolution: ['3840x2160', 'Dynamic resolution'],
    })

    expect(sorted(combinations)).toEqual(
      sorted([
        ['Wallpaper', 'Nature', 'Scene', 'Everyone', '3840 x 2160'],
        ['Wallpaper', 'Nature', 'Scene', 'Everyone', 'Dynamic resolution'],
        ['Wallpaper', 'Nature', 'Scene', 'Questionable', '3840 x 2160'],
        ['Wallpaper', 'Nature', 'Scene', 'Questionable', 'Dynamic resolution'],
      ]),
    )
  })

  it(
    'makes one query per pick from each axis, each requiring the categories',
    () => {
      fc.assert(
        fc.property(
          fc.subarray(WALLPAPER_TYPE_OPTIONS.map((option) => option.value)),
          fc.subarray([...AGE_RATING_VALUES]),
          fc.subarray(WORKSHOP_RESOLUTION_OPTIONS.slice(0, 5).map((option) => option.value)),
          fc.subarray(['Nature', 'Anime', 'Relaxing']),
          fc.subarray(['Wallpaper', 'Approved']),
          (type, ageRating, resolution, tags, category) => {
            const combinations = buildSteamFilterCombinations({
              type,
              ageRating,
              resolution,
              tags,
              category,
            })
            expect(combinations).toHaveLength(
              count(type) * count(ageRating) * count(resolution) * count(tags),
            )
            const distinct = new Set(
              combinations.map((combination) => combination.toSorted().join()),
            )
            expect(distinct.size).toBe(combinations.length)
            for (const combination of combinations) {
              for (const required of category) expect(combination).toContain(required)
              const pick = (labels: string[]) => combination.filter((tag) => labels.includes(tag))
              const typeLabels = WALLPAPER_TYPE_OPTIONS.filter((o) => type.includes(o.value)).map(
                (o) => o.label,
              )
              expect(pick(typeLabels)).toHaveLength(type.length > 0 ? 1 : 0)
              const ratingTags = ageRating.map((rating) => AGE_RATINGS[rating].workshopTag)
              expect(pick(ratingTags)).toHaveLength(ageRating.length > 0 ? 1 : 0)
              expect(pick(tags)).toHaveLength(tags.length > 0 ? 1 : 0)
            }
          },
        ),
        params(100),
      )
    },
    timeout(5000),
  )
})

describe('Steam resolutions and items', () => {
  it('converts every Steam resolution option cleanly and parses tags onto RemoteItem', () => {
    for (const option of WORKSHOP_RESOLUTION_OPTIONS) {
      expect(toSteamResolutionTag(option.value)).toBe(option.label)
    }

    expect(parseSteamResolution(['Wallpaper', 'Scene', '3840 x 2160'])).toEqual({
      width: 3840,
      height: 2160,
      label: '3840 x 2160',
    })
    expect(parseSteamResolution(['Dynamic resolution'])).toEqual({
      width: 0,
      height: 0,
      label: 'Dynamic resolution',
    })

    const [item] = mapSteamItems([
      {
        publishedFileId: 7n,
        title: 'Item 7',
        owner: { steamId64: 76561198000000000n },
        tags: ['Scene', '2560 x 1440'],
      },
    ])
    expect(item.kind).toBe('wallpaper-engine')
    expect(item.resolution).toEqual({ width: 2560, height: 1440, label: '2560 x 1440' })
  })
})
