import { useDndContext, useDroppable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import type { Zone } from './pane-arrangement'

const INDICATOR =
  'border-primary/70 bg-primary/10 pointer-events-none absolute z-20 rounded-md border-2 border-dashed'

interface PaneDropZoneProps {
  id: string
  zone: Zone
  /** Where the zone sits in its section. */
  className: string
  /** Where the mark sits in its section while a pane is over the zone. */
  indicator: string
}

/**
 * Where a dragged pane can land, marked over its section while the pane is there. It is off
 * while nothing is dragged, and over the dragged pane itself.
 */
export function PaneDropZone({ id, zone, className, indicator }: PaneDropZoneProps) {
  const { active } = useDndContext()
  const disabled = !active || ('target' in zone && zone.target === active.id)
  const { setNodeRef, isOver } = useDroppable({ id, data: zone, disabled })
  return (
    <>
      <div ref={setNodeRef} aria-hidden className={cn('pointer-events-none absolute', className)} />
      {isOver && <div className={cn(INDICATOR, indicator)} />}
    </>
  )
}
