import { useState, type ReactNode, type RefObject } from 'react'
import {
  normalizeWorkspaceModel,
  Workspace,
  type DisableDropArgs,
  type TabsetNode,
  type WorkspaceImperativeHandle,
  type WorkspaceModel,
  type WorkspaceModelInput,
  type WorkspaceNode,
} from 'react-resizable-panels'
import { ResizableHandle } from '@/components/ui/resizable'
import { DockTab } from './dock-tab'
import { HANDLE } from './sidebar-section'

const STORAGE_KEY = 'maker-dock'

export interface DockPane {
  /** Names the pane in the saved arrangement. */
  id: string
  title: string
  /** The share of the height, in percent, it starts with while the panes are stacked. */
  size: number
  /** A control at the end of the header while the pane shows, such as Add. */
  action?: ReactNode
  children: ReactNode
}

const CLASS_NAMES = {
  tabset: 'flex h-full min-h-0 flex-col',
  header: 'flex shrink-0 items-center gap-2 pr-2 pl-2',
  // A folded pane is as tall as its tab list, so the list sets the header's height
  tabList: 'flex h-10 min-w-0 flex-1 items-center gap-2',
  toolbar: 'flex shrink-0 items-center data-tabset-collapsed:hidden',
  // The workspace wraps each pane in a scroller with an unstyled scrollbar, so a pane never
  // grows past it; its own content scrolls inside instead
  tabPanels: 'flex min-h-0 flex-1 flex-col overflow-hidden',
  tabContent: 'flex min-h-0 flex-1 flex-col',
  dropIndicator:
    'border-primary/70 bg-primary/10 rounded-md border-2 border-dashed transition-[inset] duration-150',
  dragPreview:
    'bg-popover text-popover-foreground rounded-md border px-2 py-1 text-xs font-semibold tracking-wide uppercase shadow-lg',
}

const tabsetsIn = (node: WorkspaceNode): TabsetNode[] =>
  node.type === 'tabset' ? [node] : node.children.flatMap(tabsetsIn)

// The panel is narrow, so panes stack or share tabs, never sit side by side
const sideways = ({ target }: DisableDropArgs) =>
  'edge' in target
    ? target.edge === 'left' || target.edge === 'right'
    : 'region' in target && (target.region === 'left' || target.region === 'right')

const stacked = (panes: DockPane[]): WorkspaceModelInput => ({
  version: 1,
  root: {
    type: 'split',
    orientation: 'vertical',
    children: panes.map((pane) => ({
      type: 'tabset',
      id: `${pane.id}-pane`,
      size: pane.size,
      collapsible: true,
      tabs: [{ id: pane.id, title: pane.title, data: null, disableClose: true }],
    })),
  },
})

// The arrangement saved last time, while it still holds every pane
function saved(panes: DockPane[]): WorkspaceModel | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const titles = new Map(panes.map((pane) => [pane.id, pane.title]))
    const model = normalizeWorkspaceModel(JSON.parse(raw), {
      mapTab: (tab) => {
        const title = titles.get(tab.id)
        return title === undefined ? null : { ...tab, title, disableClose: true }
      },
    })
    const found = model ? tabsetsIn(model.root).flatMap(({ tabs }) => tabs.map(({ id }) => id)) : []
    return model && panes.every(({ id }) => found.includes(id)) ? model : null
  } catch {
    return null
  }
}

/** Shows a pane: picks its tab, and unfolds its pane if it is folded. */
export function showPane(dock: WorkspaceImperativeHandle | null, id: string) {
  const tabset =
    dock && tabsetsIn(dock.getModel().root).find(({ tabs }) => tabs.some((tab) => tab.id === id))
  if (!dock || !tabset) return
  dock.selectTab(id)
  if (tabset.collapsed) dock.expandTabset(tabset.id)
}

interface DockPanesProps {
  panes: DockPane[]
  /** Lets the editor show a pane, with `showPane`. */
  workspaceRef: RefObject<WorkspaceImperativeHandle | null>
}

/**
 * The upper panes of the editor's side panel. Dragging a pane's header onto the other's merges
 * them into tabs, and dragging a tab to the top or bottom edge of a pane splits them again;
 * stacked, each folds from its header and the line between them resizes them. The arrangement
 * is kept across projects and restarts.
 */
export function DockPanes({ panes, workspaceRef: workspace }: DockPanesProps) {
  const [initial] = useState(() => saved(panes) ?? stacked(panes))
  const byId = new Map(panes.map((pane) => [pane.id, pane]))

  // A pane split off by dragging starts without the fold, which stacked panes all have
  const onModelChanged = (model: WorkspaceModel) => {
    const unfoldable = tabsetsIn(model.root).filter((tabset) => !tabset.collapsible)
    if (model.root.type === 'split' && unfoldable.length > 0) {
      queueMicrotask(() => {
        for (const { id } of unfoldable) workspace.current?.updateTabset(id, { collapsible: true })
      })
      return
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(model))
    } catch {
      // Without storage the arrangement lasts until the editor closes
    }
  }

  return (
    <Workspace
      id="maker-dock"
      workspaceRef={workspace}
      defaultModel={initial}
      className="h-full min-h-0"
      classNames={CLASS_NAMES}
      tabsetMinHeight="3rem"
      disableDrop={sideways}
      onModelChanged={onModelChanged}
      renderSeparator={() => <ResizableHandle aria-label="Resize panes" className={HANDLE} />}
      renderTab={(tab, props) => <DockTab tab={tab} props={props} />}
      renderTabsetToolbar={(tabset) =>
        tabset.selectedId ? byId.get(tabset.selectedId)?.action : null
      }
      renderTabContent={(tab) => byId.get(tab.id)?.children}
    />
  )
}
