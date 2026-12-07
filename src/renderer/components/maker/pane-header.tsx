import { useDraggable } from '@dnd-kit/core'
import { cn } from '@/lib/utils'
import { FoldArrow } from './fold-arrow'
import type { SidePane } from './pane-arrangement'
import { SectionHeading } from './section-heading'
import { SECTION_TITLE, useSectionFold } from './sidebar-section'

/** A stacked pane's header: a click folds the pane, and pressing and dragging it moves the pane. */
export function PaneHeader({ pane }: { pane: SidePane }) {
  const fold = useSectionFold()
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: pane.id })
  return (
    <button
      ref={setNodeRef}
      type="button"
      {...attributes}
      {...listeners}
      aria-expanded={!fold.folded}
      aria-controls={fold.contentId}
      onClick={fold.toggle}
      className={cn(
        SECTION_TITLE,
        'hover:text-foreground focus-visible:ring-ring/50 flex h-7 min-w-0 flex-1 cursor-grab touch-none items-center gap-1.5 rounded px-1 outline-none focus-visible:ring-2 active:cursor-grabbing',
        isDragging && 'opacity-50',
      )}
    >
      <FoldArrow folded={fold.folded} />
      <SectionHeading title={pane.title} />
    </button>
  )
}
