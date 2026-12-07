import { ChevronRight } from 'lucide-react'
import { useParentTabsetState, type TabNode, type TabRenderProps } from 'react-resizable-panels'
import { cn } from '@/lib/utils'

interface DockTabProps {
  tab: TabNode
  /** What the workspace passes `renderTab`, spread onto the tab so it selects and drags. */
  props: TabRenderProps
}

/**
 * A pane's header in the side panel's dock. A pane stacked with another reads as a section title
 * with a fold arrow, and pressing it folds the pane; panes merged into one read as tabs. Either way it
 * drags, to merge the panes or split them apart.
 */
export function DockTab({ tab, props }: DockTabProps) {
  const state = useParentTabsetState()
  // Stacked panes read as sections; one pane holding both reads as tabs
  const stacked = state ? !state.isRoot : false

  return (
    <div
      {...props}
      className={cn(
        props.className,
        'text-foreground/85 hover:text-foreground focus-visible:ring-ring/50 flex h-7 cursor-grab items-center gap-1.5 rounded px-1 text-xs font-semibold tracking-wide whitespace-nowrap uppercase outline-none select-none focus-visible:ring-2 active:cursor-grabbing',
        !stacked &&
          'text-muted-foreground data-tab-selected:text-foreground data-tab-selected:after:bg-primary relative after:absolute after:inset-x-1 after:-bottom-1.5 after:h-0.5 after:rounded-full',
      )}
    >
      {stacked && (
        <ChevronRight
          className={cn(
            'text-muted-foreground size-3.5 transition-transform',
            !state?.isCollapsed && 'rotate-90',
          )}
          aria-hidden
        />
      )}
      {tab.title}
    </div>
  )
}
