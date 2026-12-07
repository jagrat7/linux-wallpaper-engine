import { useDndContext, useDraggable, useDroppable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import type { SidePane, Zone } from './pane-arrangement'
import { SECTION_TITLE } from './sidebar-section'

interface PaneTabProps {
  pane: SidePane
  selected: boolean
  /** The id of the pane's tab panel, for `aria-controls`. */
  panelId: string
  onSelect: () => void
}

/**
 * A pane's tab while the panes share a section: a click shows the pane, dragging it onto the
 * section's top or bottom half splits the panes, and the other tab can be dropped on it to swap.
 */
export function PaneTab({ pane, selected, panelId, onSelect }: PaneTabProps) {
  const { active } = useDndContext()
  const drag = useDraggable({ id: pane.id })
  const zone: Zone = { kind: 'tab', target: pane.id }
  const drop = useDroppable({
    id: `tab:${pane.id}`,
    data: zone,
    disabled: !active || active.id === pane.id,
  })
  return (
    <button
      ref={(node) => {
        drag.setNodeRef(node)
        drop.setNodeRef(node)
      }}
      type="button"
      {...drag.attributes}
      {...drag.listeners}
      role="tab"
      aria-selected={selected}
      aria-controls={panelId}
      onClick={onSelect}
      className={cn(
        SECTION_TITLE,
        'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 aria-selected:text-foreground aria-selected:after:bg-primary relative flex h-7 cursor-grab touch-none items-center rounded px-1.5 outline-none after:absolute after:inset-x-1.5 after:-bottom-1.5 after:h-0.5 after:rounded-full focus-visible:ring-2 active:cursor-grabbing',
        drag.isDragging && 'opacity-50',
        drop.isOver && 'ring-primary/70 bg-primary/10 ring-2',
      )}
    >
      {pane.title}
    </button>
  )
}
