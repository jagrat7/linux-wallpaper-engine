import { describe, expect, it } from 'vite-plus/test'
import { TABBED_ID, dropped, rearrangedLayout, type Arrangement } from './pane-arrangement'

const IDS = ['properties', 'scene']
const stacked: Arrangement = { order: ['properties', 'scene'], tabbed: false, tab: 'properties' }
const tabbed: Arrangement = { order: ['properties', 'scene'], tabbed: true, tab: 'properties' }

describe('dropping a pane', () => {
  it('shares a section as tabs when dropped on the other header, its own tab picked', () => {
    expect(dropped(stacked, 'scene', { kind: 'merge', target: 'properties' })).toEqual({
      order: ['properties', 'scene'],
      tabbed: true,
      tab: 'scene',
    })
  })

  it('swaps stacked panes when dropped on the rest of the other pane', () => {
    expect(dropped(stacked, 'properties', { kind: 'move', target: 'scene' })).toEqual({
      ...stacked,
      order: ['scene', 'properties'],
    })
  })

  it('swaps tabs and picks the dragged one when dropped on the other tab', () => {
    expect(dropped(tabbed, 'scene', { kind: 'tab', target: 'properties' })).toEqual({
      order: ['scene', 'properties'],
      tabbed: true,
      tab: 'scene',
    })
  })

  it('splits the tabs with the dragged pane on the half it was dropped on', () => {
    expect(dropped(tabbed, 'properties', { kind: 'split', edge: 'bottom' }).order).toEqual([
      'scene',
      'properties',
    ])
    expect(dropped(tabbed, 'scene', { kind: 'split', edge: 'top' })).toMatchObject({
      order: ['scene', 'properties'],
      tabbed: false,
    })
  })
})

describe('section sizes after a move', () => {
  const layout = { properties: 40, scene: 25, layers: 35 }

  it('gives the shared section both panes height, and leaves Layers alone', () => {
    expect(rearrangedLayout(layout, IDS, stacked, tabbed)).toEqual({
      [TABBED_ID]: 65,
      layers: 35,
    })
  })

  it('halves the shared section between the panes on a split', () => {
    expect(rearrangedLayout({ [TABBED_ID]: 60, layers: 40 }, IDS, tabbed, stacked)).toEqual({
      properties: 30,
      scene: 30,
      layers: 40,
    })
  })

  it('keeps each stacked pane its height when they swap', () => {
    const swapped = { ...stacked, order: ['scene', 'properties'] }
    expect(rearrangedLayout(layout, IDS, stacked, swapped)).toEqual(layout)
  })

  it('leaves the sizes alone when nothing in the group moves', () => {
    expect(rearrangedLayout(layout, IDS, stacked, stacked)).toBeNull()
    expect(rearrangedLayout(layout, IDS, tabbed, { ...tabbed, tab: 'scene' })).toBeNull()
  })
})
