import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  dropped,
  moves,
  rearrangedLayout,
  savedArrangement,
  sectionId,
  type Arrangement,
} from './pane-arrangement'

const IDS = ['effects', 'position', 'scene']
const single = (id: string) => ({ panes: [id], tab: id })
const stacked: Arrangement = { sections: IDS.map(single) }
const tabbed: Arrangement = { sections: [{ panes: IDS, tab: 'effects' }] }
const TABS = 'tabs-effects-position-scene'

describe('dropping a pane', () => {
  it('adds it to another section as the last tab, picked', () => {
    expect(dropped(stacked, 'scene', { kind: 'merge', target: 'effects' })).toEqual({
      sections: [{ panes: ['effects', 'scene'], tab: 'scene' }, single('position')],
    })
  })

  it('moves a tab into another section of tabs', () => {
    const two: Arrangement = {
      sections: [{ panes: ['effects', 'scene'], tab: 'effects' }, single('position')],
    }
    expect(dropped(two, 'position', { kind: 'tab', target: 'scene' })).toEqual({
      sections: [{ panes: ['effects', 'position', 'scene'], tab: 'position' }],
    })
  })

  it('swaps tabs in a section and picks the dragged one', () => {
    expect(dropped(tabbed, 'scene', { kind: 'tab', target: 'effects' })).toEqual({
      sections: [{ panes: ['scene', 'effects', 'position'], tab: 'scene' }],
    })
  })

  it('splits a tab off above or below its section, the next tab taking its place', () => {
    expect(
      dropped(tabbed, 'effects', { kind: 'split', target: 'effects', edge: 'bottom' }),
    ).toEqual({ sections: [{ panes: ['position', 'scene'], tab: 'position' }, single('effects')] })
    expect(dropped(tabbed, 'scene', { kind: 'split', target: 'effects', edge: 'top' })).toEqual({
      sections: [single('scene'), { panes: ['effects', 'position'], tab: 'effects' }],
    })
  })

  it('moves a stacked pane under another section', () => {
    expect(dropped(stacked, 'effects', { kind: 'split', target: 'scene', edge: 'bottom' })).toEqual(
      { sections: ['position', 'scene', 'effects'].map(single) },
    )
  })

  it('leaves the panes alone where a drop would not move one', () => {
    expect(moves(stacked, 'effects', { kind: 'split', target: 'position', edge: 'top' })).toBe(
      false,
    )
    expect(moves(stacked, 'effects', { kind: 'split', target: 'effects', edge: 'bottom' })).toBe(
      false,
    )
    expect(moves(tabbed, 'scene', { kind: 'merge', target: 'effects' })).toBe(false)
    expect(moves(stacked, 'effects', { kind: 'split', target: 'position', edge: 'bottom' })).toBe(
      true,
    )
  })
})

describe('section sizes after a move', () => {
  const layout = { effects: 30, position: 15, scene: 20, layers: 35 }

  it('gives a shared section its panes’ heights, and leaves Layers alone', () => {
    expect(rearrangedLayout(layout, stacked, tabbed)).toEqual({ [TABS]: 65, layers: 35 })
  })

  it('gives a tab split off its share of the section', () => {
    const split = dropped(tabbed, 'scene', { kind: 'split', target: 'effects', edge: 'bottom' })
    expect(rearrangedLayout({ [TABS]: 60, layers: 40 }, tabbed, split)).toEqual({
      'tabs-effects-position': 40,
      scene: 20,
      layers: 40,
    })
  })

  it('keeps each stacked pane its height when they swap', () => {
    const swapped = { sections: ['position', 'effects', 'scene'].map(single) }
    expect(rearrangedLayout(layout, stacked, swapped)).toEqual(layout)
  })

  it('leaves the sizes alone when only the picked tab or the tabs’ order changes', () => {
    expect(rearrangedLayout(layout, stacked, stacked)).toBeNull()
    const reordered = dropped(tabbed, 'scene', { kind: 'tab', target: 'effects' })
    expect(rearrangedLayout({ [TABS]: 65 }, tabbed, reordered)).toBeNull()
  })

  it('names a section of tabs the same whatever their order', () => {
    expect(sectionId({ panes: ['scene', 'effects'], tab: 'scene' })).toBe('tabs-effects-scene')
  })
})

describe('the kept arrangement', () => {
  // The editor's storage, without a browser to keep it
  const kept = new Map<string, string>()
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
    })
  })
  afterEach(() => {
    kept.clear()
    vi.unstubAllGlobals()
  })

  it('adds a new pane as a tab where the old two panes shared one', () => {
    localStorage.setItem(
      'maker-panel-arrangement',
      JSON.stringify({ order: ['scene', 'effects'], tabbed: true, tab: 'effects' }),
    )
    expect(savedArrangement(IDS)).toEqual({
      sections: [{ panes: ['scene', 'effects', 'position'], tab: 'effects' }],
    })
  })

  it('stacks a new pane under the rest where none share a section', () => {
    localStorage.setItem(
      'maker-panel-arrangement',
      JSON.stringify({ order: ['scene', 'effects'], tabbed: false, tab: 'scene' }),
    )
    expect(savedArrangement(IDS)).toEqual({
      sections: ['scene', 'effects', 'position'].map(single),
    })
  })

  it('stacks every pane when nothing is kept', () => {
    expect(savedArrangement(IDS)).toEqual(stacked)
  })
})
