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

/** How the movable panes sit: stacked as sections, or sharing one section as tabs. */
export interface Arrangement {
  /** Top first while stacked; left first while they share tabs. */
  order: string[]
  tabbed: boolean
  /** The tab showing while they share tabs. */
  tab: string
}

/** Where a dragged pane can be dropped. */
export type Zone =
  | { kind: 'merge'; target: string }
  | { kind: 'move'; target: string }
  | { kind: 'tab'; target: string }
  | { kind: 'split'; edge: 'top' | 'bottom' }

const ZONE_KINDS = new Set(['merge', 'move', 'tab', 'split'])

export const isZone = (data: unknown): data is Zone =>
  typeof data === 'object' && data !== null && 'kind' in data && ZONE_KINDS.has(String(data.kind))

const STORAGE_KEY = 'maker-panel-arrangement'

/** The panel the panes share while they are tabs. */
export const TABBED_ID = 'panes'

/** The arrangement kept from last time, while it still holds every pane. */
export function savedArrangement(ids: string[]): Arrangement {
  const fallback = { order: ids, tabbed: false, tab: ids[0] ?? '' }
  try {
    const saved: Partial<Arrangement> | null = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? 'null',
    )
    const order = saved?.order
    if (
      !saved ||
      !Array.isArray(order) ||
      order.length !== ids.length ||
      !ids.every((id) => order.includes(id))
    ) {
      return fallback
    }
    return {
      order,
      tabbed: saved.tabbed === true,
      tab: typeof saved.tab === 'string' && ids.includes(saved.tab) ? saved.tab : order[0],
    }
  } catch {
    return fallback
  }
}

export function saveArrangement(arrangement: Arrangement) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(arrangement))
  } catch {
    // Without storage the arrangement lasts until the editor closes
  }
}

/** The arrangement after `moved` is dropped on `zone`. */
export function dropped(arrangement: Arrangement, moved: string, zone: Zone): Arrangement {
  const others = arrangement.order.filter((id) => id !== moved)
  const swap = (target: string) =>
    arrayMove(
      arrangement.order,
      arrangement.order.indexOf(moved),
      arrangement.order.indexOf(target),
    )
  switch (zone.kind) {
    case 'merge':
      return { order: [...others, moved], tabbed: true, tab: moved }
    case 'move':
      return { ...arrangement, order: swap(zone.target) }
    case 'tab':
      return { ...arrangement, order: swap(zone.target), tab: moved }
  }
  return {
    ...arrangement,
    order: zone.edge === 'top' ? [moved, ...others] : [...others, moved],
    tabbed: false,
  }
}

/**
 * The section sizes once the panes move: the shared section takes both panes' height, splitting
 * halves it between them, and swapping stacked panes keeps each one's height (the group would
 * otherwise start them over at their default sizes). Null when the sections stay as they were.
 */
export function rearrangedLayout(
  layout: Layout,
  ids: string[],
  from: Arrangement,
  to: Arrangement,
): Layout | null {
  if (from.tabbed === to.tabbed) {
    const moved = from.order.some((id, index) => to.order[index] !== id)
    return !to.tabbed && moved ? layout : null
  }
  const rest = Object.fromEntries(
    Object.entries(layout).filter(([id]) => id !== TABBED_ID && !ids.includes(id)),
  )
  if (to.tabbed) {
    return { ...rest, [TABBED_ID]: ids.reduce((sum, id) => sum + (layout[id] ?? 0), 0) }
  }
  const share = (layout[TABBED_ID] ?? 0) / ids.length
  return { ...rest, ...Object.fromEntries(ids.map((id) => [id, share])) }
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
  switch (zone.kind) {
    case 'merge':
      return `${titleOf(zone.target)}'s header, to share it as tabs`
    case 'move':
      return `${titleOf(zone.target)}, to swap places`
    case 'tab':
      return `the ${titleOf(zone.target)} tab, to swap tabs`
  }
  return `the ${zone.edge} half, to split the tabs`
}
