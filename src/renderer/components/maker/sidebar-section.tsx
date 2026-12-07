import { useId, useState, type ReactNode, type RefObject } from 'react'
import { ChevronRight } from 'lucide-react'
import { usePanelRef, type GroupImperativeHandle } from 'react-resizable-panels'
import { ResizablePanel } from '@/components/ui/resizable'
import { cn } from '@/lib/utils'

// A folded section keeps just its header, h-10
const HEADER_HEIGHT = '2.5rem'

interface SidebarSectionProps {
  /** Names the section's size in the saved layout. */
  id: string
  title: string
  /** A small count beside the title, such as how many effects there are. */
  count?: number
  /** A control at the end of the header, such as Add; hidden while the section is folded. */
  action?: ReactNode
  defaultSize: string
  minSize: string
  /** Always open: it has no fold, and dragging can't shut it. */
  fixed?: boolean
  /** The group the section is in, with the section that takes or gives the room it folds. */
  group?: { ref: RefObject<GroupImperativeHandle | null>; spare: string }
  className?: string
  children: ReactNode
}

/**
 * One section of the editor's side panel, inside a vertical `ResizablePanelGroup`: its edges
 * drag to resize it, and unless it is fixed, its header folds it down to just the header and
 * opens it again.
 */
export function SidebarSection({
  id,
  title,
  count,
  action,
  defaultSize,
  minSize,
  fixed,
  group,
  className,
  children,
}: SidebarSectionProps) {
  const panel = usePanelRef()
  const [folded, setFolded] = useState(false)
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

  // Folding hands the room to the spare section, and opening takes it back from there, rather
  // than from whichever section is next to this one
  const toggle = () => {
    const before = group?.ref.current?.getLayout()
    if (folded) panel.current?.expand()
    else panel.current?.collapse()
    const after = group?.ref.current?.getLayout()
    if (!group?.ref.current || !before || !after || group.spare === id) return
    const layout = { ...before, [id]: after[id] ?? 0 }
    const others = Object.entries(layout).filter(([key]) => key !== group.spare)
    layout[group.spare] = 100 - others.reduce((sum, [, size]) => sum + size, 0)
    group.ref.current.setLayout(layout)
  }

  return (
    <ResizablePanel
      id={id}
      panelRef={panel}
      defaultSize={defaultSize}
      minSize={minSize}
      collapsible={!fixed}
      collapsedSize={HEADER_HEIGHT}
      // Dragging a section shut folds it too
      onResize={() => setFolded(panel.current?.isCollapsed() ?? false)}
    >
      <section aria-label={title} className="flex h-full min-h-0 flex-col">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 pr-2 pl-2">
          <h3 className="text-foreground/85 text-xs font-semibold tracking-wide uppercase">
            {fixed ? (
              // Where the fold's arrow would be stays empty, so titles line up
              <span className="flex items-center gap-1.5 px-1">
                <span className="size-3.5" aria-hidden />
                {heading}
              </span>
            ) : (
              <button
                type="button"
                aria-expanded={!folded}
                aria-controls={contentId}
                onClick={toggle}
                className="hover:text-foreground focus-visible:ring-ring/50 flex items-center gap-1.5 rounded px-1 uppercase outline-none focus-visible:ring-2"
              >
                <ChevronRight
                  className={cn(
                    'text-muted-foreground size-3.5 transition-transform',
                    !folded && 'rotate-90',
                  )}
                  aria-hidden
                />
                {heading}
              </button>
            )}
          </h3>
          {!folded && action}
        </div>
        <div
          id={contentId}
          hidden={folded}
          className={cn('flex min-h-0 flex-1 flex-col', className)}
        >
          {children}
        </div>
      </section>
    </ResizablePanel>
  )
}
