import { describe, expect, it } from 'vite-plus/test'
import { searchOn, selectionOn } from './browse-source.utils'

describe('searchOn', () => {
  it('shows the search on the source it was typed for', () => {
    expect(searchOn({ remote: 'dharmx', query: 'forest' }, 'dharmx')).toBe('forest')
  })

  it('starts empty on another source', () => {
    expect(searchOn({ remote: 'dharmx', query: 'forest' }, 'bjarneo')).toBe('')
  })
})

describe('selectionOn', () => {
  const bjarneoItem = { id: 'b1', provider: 'bjarneo' as const }

  it('keeps a wallpaper picked on the shown source', () => {
    expect(selectionOn(bjarneoItem, 'bjarneo')).toBe(bjarneoItem)
  })

  it("drops a wallpaper picked on another source, so its Download cannot ask this source's remote", () => {
    expect(selectionOn(bjarneoItem, 'dharmx')).toBeNull()
  })

  it('is empty with nothing picked', () => {
    expect(selectionOn(null, 'steam')).toBeNull()
  })
})
