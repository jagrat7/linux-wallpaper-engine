import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_PLAYLIST_SETTINGS } from '@wallpaperx/contracts/playlist'
import { appendMissing, columnsForWidth, editedPlaylistSettings, replaceEqualDeep } from './utils'

describe('columnsForWidth', () => {
  it.each([
    ['compact', 9, 14],
    ['medium', 7, 10],
    ['large', 4, 6],
  ] as const)('fits the %s tiles to the window', (density, at1400, at2560) => {
    // The grid's width in a 1400px and a 2560px window
    expect(columnsForWidth(1224, density)).toBe(at1400)
    expect(columnsForWidth(2330, density)).toBe(at2560)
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

describe('replaceEqualDeep', () => {
  it('returns the previous value when the next one is deeply equal', () => {
    const previous = { items: [{ id: 'a', tags: ['x'] }], total: 1 }
    expect(replaceEqualDeep(previous, { items: [{ id: 'a', tags: ['x'] }], total: 1 })).toBe(
      previous,
    )
  })

  it('keeps the unchanged parts of a changed value', () => {
    const previous = { items: [{ id: 'a' }, { id: 'b' }], total: 2 }
    const next = replaceEqualDeep(previous, { items: [{ id: 'a' }, { id: 'c' }], total: 2 })
    expect(next).toEqual({ items: [{ id: 'a' }, { id: 'c' }], total: 2 })
    expect(next).not.toBe(previous)
    expect(next.items[0]).toBe(previous.items[0])
    expect(next.items[1]).not.toBe(previous.items[1])
  })

  it('takes the next value when keys are added or removed', () => {
    const previous: Record<string, unknown> = { a: 1, b: undefined }
    expect(replaceEqualDeep(previous, { a: 1 })).not.toBe(previous)
    expect(replaceEqualDeep({ a: 1 }, { a: 1, b: undefined })).toEqual({ a: 1, b: undefined })
    expect(replaceEqualDeep([1, 2], [1, 2, 3])).toEqual([1, 2, 3])
  })

  it('takes the next value when there is nothing to share', () => {
    const date = new Date(0)
    expect(replaceEqualDeep(undefined, { a: 1 })).toEqual({ a: 1 })
    expect(replaceEqualDeep({ a: 1 }, [1])).toEqual([1])
    expect(replaceEqualDeep(new Date(0), date)).toBe(date)
  })
})
