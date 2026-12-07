import { useDraggable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import type { SidePane } from './pane-arrangement'
import { usePaneDrop } from './pane-drop-zone'
import { SECTION_TITLE } from './sidebar-section'

interface PaneTabProps {
  pane: SidePane
  selected: boolean
  /** The id of the pane's tab panel, for `aria-controls`. */
  panelId: string
  onSelect: () => void
}

/**
 * A pane's tab while panes share a section: a click shows the pane, and it drags like a stacked
 * pane's header. Another pane dropped on it takes its place.
 */
export function PaneTab({ pane, selected, panelId, onSelect }: PaneTabProps) {
  const drag = useDraggable({ id: pane.id })
  const drop = usePaneDrop(`tab:${pane.id}`, { kind: 'tab', target: pane.id })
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
      title={pane.title}
      onClick={onSelect}
      className={cn(
        SECTION_TITLE,
        'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 aria-selected:text-foreground aria-selected:after:bg-primary relative flex h-7 min-w-0 cursor-grab touch-none items-center rounded px-1.5 outline-none after:absolute after:inset-x-1.5 after:-bottom-1.5 after:h-0.5 after:rounded-full focus-visible:ring-2 active:cursor-grabbing',
        drag.isDragging && 'opacity-50',
        drop.isOver && 'ring-primary/70 bg-primary/10 ring-2',
      )}
    >
      {/* A narrow panel shortens the tabs rather than pushing Add out */}
      <span className="truncate">{pane.title}</span>
    </button>
  )
}
