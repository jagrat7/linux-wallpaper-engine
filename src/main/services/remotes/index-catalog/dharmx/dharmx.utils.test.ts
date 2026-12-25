import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { parseWallsManifest } from './dharmx.utils'

const manifest: unknown = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'manifest.json'), 'utf8'),
)

describe('parseWallsManifest', () => {
  it("reads dharmx/walls' manifest and keeps its WebP files and leaves out its MP4s", () => {
    const entries = parseWallsManifest(manifest)
    expect(entries.map((entry) => entry.path)).toEqual([
      'abstract/a_black_and_white_drawing_of_a_person_with_a_blindfold.png',
      'abstract/a_black_and_white_drawing_of_a_woman_in_a_black_and_white_dress.jpg',
      'anime/a_beach_with_a_bridge_and_trees_01.jpg',
      'anime/a_beach_with_a_bridge_and_trees.jpg',
      'animated/box.gif',
      'anime/aeb9uhrbr41a1.webp',
      'nature/a_beach_with_waves_and_cliffs.jpg',
    ])
    expect(entries[0]).toEqual({
      path: 'abstract/a_black_and_white_drawing_of_a_person_with_a_blindfold.png',
      title: 'A black and white drawing of a person with a blindfold',
      category: 'abstract',
      tags: ['abstract'],
      width: 1920,
      height: 1080,
      bytes: 399164,
    })
  })

  it('titles a file without alt text by its name, and drops unsafe paths', () => {
    expect(
      parseWallsManifest({
        files: [
          { path: 'nature/a_quiet_lake-01.jpg', type: 'image' },
          { path: 'a/../../b.png', type: 'image' },
        ],
      }),
    ).toEqual([{ path: 'nature/a_quiet_lake-01.jpg', title: 'A quiet lake 01', tags: [] }])
  })

  it('answers nothing for a file of another shape', () => {
    expect(parseWallsManifest({ 'dark/blue/a.jpg': { title: 'A' } })).toEqual([])
    expect(parseWallsManifest(null)).toEqual([])
  })
})
