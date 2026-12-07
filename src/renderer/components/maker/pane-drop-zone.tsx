import { createContext, use } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import type { Zone } from './pane-arrangement'

const INDICATOR =
  'border-primary/70 bg-primary/10 pointer-events-none absolute z-20 rounded-md border-2 border-dashed'

/** Whether the pane being dragged would move if dropped on a zone; false while none is. */
export const PaneDropContext = createContext<(zone: Zone) => boolean>(() => false)

/** A place a dragged pane can land, off wherever dropping it would leave every pane as it is. */
export function usePaneDrop(id: string, zone: Zone) {
  const lands = use(PaneDropContext)
  return useDroppable({ id, data: zone, disabled: !lands(zone) })
}

interface PaneDropZoneProps {
  id: string
  zone: Zone
  /** Where the zone sits in its section. */
  className: string
  /** Where the mark sits in its section while a pane is over the zone. */
  indicator: string
}

/** Where a dragged pane can land, marked over its section while the pane is there. */
export function PaneDropZone({ id, zone, className, indicator }: PaneDropZoneProps) {
  const { setNodeRef, isOver } = usePaneDrop(id, zone)
  return (
    <>
      <div ref={setNodeRef} aria-hidden className={cn('pointer-events-none absolute', className)} />
      {isOver && <div className={cn(INDICATOR, indicator)} />}
    </>
  )
}
