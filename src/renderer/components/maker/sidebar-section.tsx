import type { ReactNode } from 'react'
import { ResizablePanel } from '@/components/ui/resizable'
import { cn } from '@/lib/utils'

/** The side panel's lines that can be dragged, which light up under the pointer. */
export const HANDLE =
  'bg-border/65 hover:bg-primary/50 data-[separator=active]:bg-primary transition-colors'

interface SidebarSectionProps {
  /** Names the section's size in the saved layout. */
  id: string
  title: string
  /** A small count beside the title, such as how many layers there are. */
  count?: number
  /** A control at the end of the header, such as Add. */
  action?: ReactNode
  defaultSize: string
  minSize: string
  className?: string
  children: ReactNode
}

/**
 * A section of the editor's side panel that is always open, inside a vertical
 * `ResizablePanelGroup` whose handles resize it. Its title lines up with the panes above it,
 * whose headers start with a fold arrow.
 */
export function SidebarSection({
  id,
  title,
  count,
  action,
  defaultSize,
  minSize,
  className,
  children,
}: SidebarSectionProps) {
  return (
    <ResizablePanel id={id} defaultSize={defaultSize} minSize={minSize}>
      <section aria-label={title} className="flex h-full min-h-0 flex-col">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 pr-2 pl-2">
          <h3 className="text-foreground/85 flex items-center gap-1.5 px-1 text-xs font-semibold tracking-wide uppercase">
            <span className="size-3.5" aria-hidden />
            {title}
            {count !== undefined && (
              <span className="bg-muted text-muted-foreground rounded-full px-1.5 text-[10px] font-medium tabular-nums">
                {count}
              </span>
            )}
          </h3>
          {action}
        </div>
        <div className={cn('flex min-h-0 flex-1 flex-col', className)}>{children}</div>
      </section>
    </ResizablePanel>
  )
}
