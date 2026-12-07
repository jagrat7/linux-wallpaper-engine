import { useId, useImperativeHandle, useState, type ReactNode, type Ref } from 'react'
import { ChevronRight } from 'lucide-react'
import { usePanelRef } from 'react-resizable-panels'
import { ResizablePanel } from '@/components/ui/resizable'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import { cn } from '@/lib/utils'

// A folded section keeps just its header, h-10
const HEADER_HEIGHT = '2.5rem'

/** The side panel's lines that can be dragged, which light up under the pointer. */
export const HANDLE =
  'bg-border/65 hover:bg-primary/50 data-[separator=active]:bg-primary transition-colors'

const TITLE = 'text-foreground/85 text-xs font-semibold tracking-wide uppercase'

interface SidebarSectionProps {
  /** Names the section's size in the saved layout, and its place in a `Sortable`. */
  id: string
  title: string
  /** A small count beside the title, such as how many layers there are. */
  count?: number
  /** A control at the end of the header, such as Add; hidden while the section is folded. */
  action?: ReactNode
  defaultSize: string
  minSize: string
  /**
   * Folds down to its header from the arrow there, and drags by its header within the
   * `Sortable` around its group. Without it the section is always open and stays put.
   */
  movable?: boolean
  /**
   * Lets the editor unfold the section. Its content shows in the same render, rather than once
   * the panel reports its new size, so a field in it can take focus as it mounts.
   */
  sectionRef?: Ref<{ unfold: () => void }>
  className?: string
  children: ReactNode
}

/**
 * One section of the editor's side panel, inside a vertical `ResizablePanelGroup`: the lines
 * between sections drag to resize them. A movable section also folds from its header, and its
 * header drags it above or below the other movable sections.
 */
export function SidebarSection({
  id,
  title,
  count,
  action,
  defaultSize,
  minSize,
  movable,
  sectionRef,
  className,
  children,
}: SidebarSectionProps) {
  const panel = usePanelRef()
  const [folded, setFolded] = useState(false)
  useImperativeHandle(sectionRef, () => ({
    unfold: () => {
      if (!panel.current?.isCollapsed()) return
      setFolded(false)
      panel.current.expand()
    },
  }))
  const contentId = useId()
  const heading = (
    <>
      {title}
      {count !== undefined && (
        <span className="bg-muted text-muted-foreground rounded-full px-1.5 text-[10px] font-medium tabular-nums">
          {count}
        </span>
      )}
    </>
  )

  const section = (
    <section aria-label={title} className="bg-sidebar flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 pr-2 pl-2">
        {movable ? (
          // A click folds it; pressing and dragging moves it, as does Space then the arrow keys
          <SortableHandle asChild>
            <button
              type="button"
              aria-expanded={!folded}
              aria-controls={contentId}
              onClick={() => (folded ? panel.current?.expand() : panel.current?.collapse())}
              className={cn(
                TITLE,
                'hover:text-foreground focus-visible:ring-ring/50 flex h-7 min-w-0 flex-1 cursor-grab items-center gap-1.5 rounded px-1 outline-none focus-visible:ring-2 active:cursor-grabbing',
              )}
            >
              <ChevronRight
                className={cn(
                  'text-muted-foreground size-3.5 shrink-0 transition-transform',
                  !folded && 'rotate-90',
                )}
                aria-hidden
              />
              {heading}
            </button>
          </SortableHandle>
        ) : (
          // Where the fold's arrow would be stays empty, so titles line up
          <h3 className={cn(TITLE, 'flex items-center gap-1.5 px-1')}>
            <span className="size-3.5" aria-hidden />
            {heading}
          </h3>
        )}
        {!folded && action}
      </div>
      <div id={contentId} hidden={folded} className={cn('flex min-h-0 flex-1 flex-col', className)}>
        {children}
      </div>
    </section>
  )

  return (
    <ResizablePanel
      id={id}
      panelRef={panel}
      defaultSize={defaultSize}
      minSize={minSize}
      collapsible={movable}
      collapsedSize={HEADER_HEIGHT}
      // A dragged section shows over its neighbours instead of being cut off by its panel
      style={{ overflow: 'visible' }}
      // Dragging a section shut folds it too
      onResize={() => setFolded(panel.current?.isCollapsed() ?? false)}
    >
      {movable ? (
        <SortableItem value={id} className="h-full data-dragging:shadow-lg">
          {section}
        </SortableItem>
      ) : (
        section
      )}
    </ResizablePanel>
  )
}
