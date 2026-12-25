import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { parseWallpapersJson } from './bjarneo.utils'

const index: unknown = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'wallpapers.json'), 'utf8'),
)

describe('parseWallpapersJson', () => {
  it("reads bjarneo/wallpapers' index down to what browsing needs", () => {
    const entries = parseWallpapersJson(index)
    expect(entries).toHaveLength(6)
    expect(entries[0]).toEqual({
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

  it('drops entries whose paths would leave the library folder', () => {
    const entries = parseWallpapersJson({
      '../escape.jpg': { title: 'Escape' },
      'dark/blue/ok.jpg': { title: 'Fine', medium_path: '/etc/passwd' },
      'dark/blue/notes.txt': { title: 'Text' },
    })
    expect(entries.map((entry) => [entry.path, entry.preview])).toEqual([
      ['dark/blue/ok.jpg', undefined],
    ])
  })

  it('answers nothing for a file of another shape', () => {
    expect(parseWallpapersJson({ files: 'not an index' })).toEqual([])
    expect(parseWallpapersJson([])).toEqual([])
  })
})
