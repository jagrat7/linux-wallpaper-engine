import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_PLAYLIST_SETTINGS } from '../../shared/contracts/playlist'
import { appendMissing, columnsForWidth, editedPlaylistSettings } from './utils'

describe('columnsForWidth', () => {
  it.each([
    ['compact', 630, 3],
    ['medium', 630, 2],
    ['large', 630, 1],
  ] as const)('uses the %s grid density', (density, width, expected) => {
    expect(columnsForWidth(width, density)).toBe(expected)
  })

  it('caps the grid at six columns', () => {
    expect(columnsForWidth(5000, 'compact')).toBe(6)
  })

  it('always renders at least one column', () => {
    expect(columnsForWidth(0, 'large')).toBe(1)
  })

  it('keeps two medium cards beside the details panel at the workshop width', () => {
    expect(columnsForWidth(464, 'medium')).toBe(2)
  })
})

describe('appendMissing', () => {
  it('keeps every item, repeats too, and adds only what is not there yet', () => {
    expect(appendMissing(['a', 'b', 'a'], ['c', 'a', 'c'])).toEqual(['a', 'b', 'a', 'c'])
  })
})

describe('editedPlaylistSettings', () => {
  it('keeps the settings the editor does not show', () => {
    const imported = {
      ...DEFAULT_PLAYLIST_SETTINGS,
      timeunit: 'minutes' as const,
      updateonpause: true,
      videosequence: true,
      overrides: { volume: 20 },
    }

    expect(editedPlaylistSettings(imported, { delay: 5, order: 'random', overrides: {} })).toEqual({
      ...imported,
      delay: 5,
      order: 'random',
      overrides: {},
    })
  })

  it('starts a new playlist from the defaults', () => {
    expect(
      editedPlaylistSettings(undefined, { delay: 2, order: 'sequential', overrides: {} }),
    ).toEqual({
      ...DEFAULT_PLAYLIST_SETTINGS,
      delay: 2,
      overrides: {},
    })
  })
})
