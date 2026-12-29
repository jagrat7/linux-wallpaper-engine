import type { CollisionDetection, KeyboardCoordinateGetter } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import type { ReactNode } from 'react'
import type { Layout } from 'react-resizable-panels'

/** One of the side panel's movable panes, such as Effects or Scene. */
export interface SidePane {
  /** Names the pane in the saved arrangement and layout. */
  id: string
  title: string
  /** A control at the end of the header while the pane shows, such as Add. */
  action?: ReactNode
  /** Its share of the height while the panes are stacked. */
  defaultSize: string
  minSize: string
  children: ReactNode
}

/** One section of the side panel: a single pane, or several sharing it as tabs. */
export interface PaneSection {
  /** Left first while they share tabs. */
  panes: string[]
  /** The pane showing while they share tabs. */
  tab: string
}

/** How the movable panes sit: the side panel's sections, top first. */
export interface Arrangement {
  sections: PaneSection[]
}

/** Where a dragged pane can be dropped, by a pane in the section it lands on. */
export type Zone =
  | { kind: 'merge'; target: string }
  | { kind: 'tab'; target: string }
  | { kind: 'split'; target: string; edge: 'top' | 'bottom' }

const ZONE_KINDS = new Set(['merge', 'tab', 'split'])

export const isZone = (data: unknown): data is Zone =>
  typeof data === 'object' && data !== null && 'kind' in data && ZONE_KINDS.has(String(data.kind))

const STORAGE_KEY = 'maker-panel-arrangement'

const single = (id: string): PaneSection => ({ panes: [id], tab: id })

/**
 * Names a section's size in the layout: its pane's id, or one for the panes sharing it as tabs
 * whichever tab is picked or leftmost.
 */
export const sectionId = (section: PaneSection) =>
  section.panes.length === 1
    ? (section.panes[0] ?? '')
    : `tabs-${section.panes.toSorted().join('-')}`

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const tabOf = (section: object, panes: string[]) =>
  'tab' in section && typeof section.tab === 'string' ? section.tab : (panes[0] ?? '')

// The sections as kept, or as kept before there were more than two panes: all stacked or all tabs
function keptSections(saved: unknown): PaneSection[] {
  if (typeof saved !== 'object' || saved === null) return []
  if ('order' in saved) {
    const order = strings(saved.order)
    return 'tabbed' in saved && saved.tabbed === true
      ? [{ panes: order, tab: tabOf(saved, order) }]
      : order.map(single)
  }
  if (!('sections' in saved) || !Array.isArray(saved.sections)) return []
  return saved.sections.flatMap((section: unknown) => {
    if (typeof section !== 'object' || section === null || !('panes' in section)) return []
    const panes = strings(section.panes)
    return [{ panes, tab: tabOf(section, panes) }]
  })
}

/**
 * The arrangement kept from last time, without panes that are gone. A pane new since then joins
 * the first section of tabs, or gets its own section under the rest.
 */
export function savedArrangement(ids: string[], key = STORAGE_KEY): Arrangement {
  let saved: unknown = null
  try {
    saved = JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    // Without storage, or with something unreadable in it, every pane gets its own section
  }
  const placed = new Set<string>()
  const sections = keptSections(saved).flatMap((section) => {
    const panes = section.panes.filter((id) => ids.includes(id) && !placed.has(id))
    for (const id of panes) placed.add(id)
    if (panes.length === 0) return []
    return [{ panes, tab: panes.includes(section.tab) ? section.tab : (panes[0] ?? '') }]
  })
  const added = ids.filter((id) => !placed.has(id))
  const tabs = sections.find((section) => section.panes.length > 1)
  if (tabs) tabs.panes.push(...added)
  else sections.push(...added.map(single))
  return { sections }
}

export function saveArrangement(arrangement: Arrangement, key = STORAGE_KEY) {
  try {
    localStorage.setItem(key, JSON.stringify(arrangement))
  } catch {
    // Without storage the arrangement lasts until the editor closes
  }
}

// The section without the pane, its tab passing to the pane that took the removed one's place
function without(section: PaneSection, id: string): PaneSection {
  const index = section.panes.indexOf(id)
  if (index < 0) return section
  const panes = section.panes.filter((pane) => pane !== id)
  return { panes, tab: section.tab === id ? (panes[index] ?? panes.at(-1) ?? '') : section.tab }
}

/**
 * The arrangement after `moved` is dropped on `zone`: onto a section's header it joins that
 * section as its last tab, onto a tab it takes that tab's place, and onto the top or bottom half
 * of a section it gets a section of its own above or below that one.
 */
export function dropped(arrangement: Arrangement, moved: string, zone: Zone): Arrangement {
  const at = arrangement.sections.findIndex((section) => section.panes.includes(zone.target))
  const target = arrangement.sections[at]
  if (!target || !arrangement.sections.some((section) => section.panes.includes(moved))) {
    return arrangement
  }
  // Its own section's header is where it already is
  if (zone.kind === 'merge' && target.panes.includes(moved)) return arrangement
  if (zone.kind === 'tab' && target.panes.includes(moved)) {
    const panes = arrayMove(
      target.panes,
      target.panes.indexOf(moved),
      target.panes.indexOf(zone.target),
    )
    return { sections: arrangement.sections.with(at, { panes, tab: moved }) }
  }
  // Emptied sections stay until the end, so `at` still finds the target's
  const sections = arrangement.sections.map((section) => without(section, moved))
  const landing = sections[at] ?? target
  if (zone.kind === 'merge') {
    sections[at] = { panes: [...landing.panes, moved], tab: moved }
  } else if (zone.kind === 'tab') {
    const panes = landing.panes.toSpliced(landing.panes.indexOf(zone.target), 0, moved)
    sections[at] = { panes, tab: moved }
  } else {
    sections.splice(zone.edge === 'top' ? at : at + 1, 0, single(moved))
  }
  return { sections: sections.filter((section) => section.panes.length > 0) }
}

const shape = (arrangement: Arrangement) =>
  JSON.stringify(arrangement.sections.map((section) => section.panes))

/** Whether dropping `moved` on `zone` moves any pane, rather than leaving them where they are. */
export const moves = (arrangement: Arrangement, moved: string, zone: Zone) =>
  shape(dropped(arrangement, moved, zone)) !== shape(arrangement)

/**
 * The section sizes once the panes move. Each pane brings its share of the height, its section's
 * split evenly between that section's tabs: panes that join as tabs add up their heights, a pane
 * split off takes its share, and sections that only swap keep theirs (the group would otherwise
 * start them over at their default sizes). Null when the sections stay as they were.
 */
export function rearrangedLayout(
  layout: Layout,
  from: Arrangement,
  to: Arrangement,
): Layout | null {
  const before = from.sections.map(sectionId)
  const after = to.sections.map(sectionId)
  if (before.join() === after.join()) return null
  const shares = new Map(
    from.sections.flatMap((section) =>
      section.panes.map((id) => [id, (layout[sectionId(section)] ?? 0) / section.panes.length]),
    ),
  )
  const rest = Object.entries(layout).filter(([id]) => !before.includes(id))
  return Object.fromEntries([
    ...rest,
    ...to.sections.map((section) => [
      sectionId(section),
      section.panes.reduce((sum, id) => sum + (shares.get(id) ?? 0), 0),
    ]),
  ])
}

const centre = (rect: { top: number; left: number; width: number; height: number }) => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2,
})

/** The smallest zone under the pointer, or under the dragged header's centre from the keyboard. */
export const zoneUnder: CollisionDetection = ({
  collisionRect,
  droppableRects,
  droppableContainers,
  pointerCoordinates,
}) => {
  const point = pointerCoordinates ?? centre(collisionRect)
  return droppableContainers
    .flatMap((container) => {
      const rect = droppableRects.get(container.id)
      if (container.disabled || !rect) return []
      const inside =
        point.x >= rect.left &&
        point.x <= rect.right &&
        point.y >= rect.top &&
        point.y <= rect.bottom
      return inside
        ? [
            {
              id: container.id,
              data: { droppableContainer: container, value: rect.width * rect.height },
            },
          ]
        : []
    })
    .toSorted((a, b) => a.data.value - b.data.value)
}

const STEPS: Record<string, { axis: 'x' | 'y'; sign: 1 | -1 }> = {
  ArrowDown: { axis: 'y', sign: 1 },
  ArrowUp: { axis: 'y', sign: -1 },
  ArrowRight: { axis: 'x', sign: 1 },
  ArrowLeft: { axis: 'x', sign: -1 },
}

/** From the keyboard, the arrow keys step the dragged header onto the nearest zone that way. */
export const toNextZone: KeyboardCoordinateGetter = (
  event,
  { currentCoordinates, context: { collisionRect, droppableRects, droppableContainers } },
) => {
  const step = STEPS[event.code]
  if (!step || !collisionRect) return undefined
  event.preventDefault()
  const from = centre(collisionRect)
  const next = droppableContainers
    .getEnabled()
    .flatMap((container) => droppableRects.get(container.id) ?? [])
    .map(centre)
    .filter((point) => (point[step.axis] - from[step.axis]) * step.sign > 1)
    .toSorted(
      (a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y),
    )[0]
  if (!next) return currentCoordinates
  return { x: currentCoordinates.x + next.x - from.x, y: currentCoordinates.y + next.y - from.y }
}

/** What a screen reader hears while a pane is over a zone. */
export function describeZone(zone: Zone, titleOf: (id: string) => string): string {
  const title = titleOf(zone.target)
  if (zone.kind === 'merge') return `${title}'s header, to share it as tabs`
  if (zone.kind === 'tab') return `the ${title} tab, to take its place`
  return `the ${zone.edge} half of ${title}, to sit ${zone.edge === 'top' ? 'above' : 'below'} it`
}
