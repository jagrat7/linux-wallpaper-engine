import {
  createContext,
  use,
  useId,
  useImperativeHandle,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { usePanelRef } from 'react-resizable-panels'
import { ResizablePanel } from '@/components/ui/resizable'
import { cn } from '@/lib/utils'

// A folded section keeps just its header, h-10
const HEADER_HEIGHT = '2.5rem'

/** The side panel's lines that can be dragged, which light up under the pointer. */
export const HANDLE =
  'bg-border/65 hover:bg-primary/50 data-[separator=active]:bg-primary transition-colors'

/** How a section's title reads: small, bold capitals. */
export const SECTION_TITLE = 'text-foreground/85 text-xs font-semibold tracking-wide uppercase'

/** Lets the editor unfold a section. */
export interface SectionHandle {
  unfold: () => void
}

/** What a section's header needs to fold it. */
export interface SectionFold {
  folded: boolean
  toggle: () => void
  /** The id of the content the header folds, for `aria-controls`. */
  contentId: string
}

const SectionFoldContext = createContext<SectionFold | null>(null)

/** The fold of the section a header sits in. */
export function useSectionFold(): SectionFold {
  const fold = use(SectionFoldContext)
  if (!fold) throw new Error('useSectionFold must be inside a SidebarSection')
  return fold
}

interface SidebarSectionProps {
  /** Names the section's size in the saved layout. */
  id: string
  /** Names the section for assistive tech. */
  label: string
  /** The header's content, left of `action`; it folds the section with `useSectionFold`. */
  header: ReactNode
  /** A control at the end of the header, such as Add; hidden while the section is folded. */
  action?: ReactNode
  defaultSize: string
  minSize: string
  /** Folds down to its header, from the header or by dragging its lower line shut. */
  foldable?: boolean
  /**
   * Lets the editor unfold the section. Its content shows in the same render, rather than once
   * the panel reports its new size, so a field in it can take focus as it mounts.
   */
  sectionRef?: Ref<SectionHandle>
  /** Draws a line under the header, as under a row of tabs. */
  divided?: boolean
  /** Drawn over the whole section, such as where a dragged pane would land. */
  overlay?: ReactNode
  className?: string
  children: ReactNode
}

/**
 * One section of the editor's side panel, inside a vertical `ResizablePanelGroup`: the lines
 * between sections drag to resize them, and a foldable section folds down to its header.
 */
export function SidebarSection({
  id,
  label,
  header,
  action,
  defaultSize,
  minSize,
  foldable,
  sectionRef,
  divided,
  overlay,
  className,
  children,
}: SidebarSectionProps) {
  const panel = usePanelRef()
  const [folded, setFolded] = useState(false)
  const contentId = useId()
  useImperativeHandle(sectionRef, () => ({
    unfold: () => {
      if (!panel.current?.isCollapsed()) return
      setFolded(false)
      panel.current.expand()
    },
  }))
  const fold = {
    folded,
    toggle: () => (folded ? panel.current?.expand() : panel.current?.collapse()),
    contentId,
  }

  return (
    <ResizablePanel
      id={id}
      panelRef={panel}
      defaultSize={defaultSize}
      minSize={minSize}
      collapsible={foldable}
      collapsedSize={HEADER_HEIGHT}
      // Dragging a section shut folds it too
      onResize={() => setFolded(panel.current?.isCollapsed() ?? false)}
    >
      <section aria-label={label} className="bg-sidebar relative flex h-full min-h-0 flex-col">
        <div
          className={cn(
            'flex h-10 shrink-0 items-center justify-between gap-2 pr-2 pl-2',
            divided && !folded && 'border-border/65 border-b',
          )}
        >
          <SectionFoldContext value={fold}>{header}</SectionFoldContext>
          {!folded && action}
        </div>
        <div
          id={contentId}
          hidden={folded}
          className={cn('flex min-h-0 flex-1 flex-col', className)}
        >
          {children}
        </div>
        {overlay}
      </section>
    </ResizablePanel>
  )
}
