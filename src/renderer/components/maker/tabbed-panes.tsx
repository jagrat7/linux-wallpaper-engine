import type { Ref } from 'react'
import { ResizableHandle } from '@/components/ui/resizable'
import { TABBED_ID, type SidePane } from './pane-arrangement'
import { PaneDropZone } from './pane-drop-zone'
import { PaneTabList, panePanelId } from './pane-tab-list'
import { HANDLE, SidebarSection, type SectionHandle } from './sidebar-section'

interface TabbedPanesProps {
  panes: SidePane[]
  /** The pane whose tab is picked. */
  tab: string
  sectionRef: Ref<SectionHandle>
  onSelect: (id: string) => void
}

/**
 * The movable panes sharing one section as tabs, followed by its resize line. A tab dragged onto
 * the section's top or bottom half splits the panes again, that pane on that side.
 */
export function TabbedPanes({ panes, tab, sectionRef, onSelect }: TabbedPanesProps) {
  const shown = panes.find((pane) => pane.id === tab) ?? panes[0]
  // Before any size is kept, it starts as tall as the panes would be stacked
  const stacked = panes.reduce((sum, pane) => sum + Number.parseFloat(pane.defaultSize), 0)

  return (
    <>
      <SidebarSection
        id={TABBED_ID}
        label={panes.map((pane) => pane.title).join(' and ')}
        header={<PaneTabList panes={panes} shown={shown?.id ?? ''} onSelect={onSelect} />}
        action={shown?.action}
        defaultSize={Number.isFinite(stacked) && stacked > 0 ? `${stacked}%` : '65%'}
        minSize="8rem"
        foldable
        divided
        sectionRef={sectionRef}
        overlay={
          <>
            <PaneDropZone
              id="split:top"
              zone={{ kind: 'split', edge: 'top' }}
              className="inset-x-0 top-10 h-[calc(50%-1.25rem)]"
              indicator="inset-x-1 top-10 h-[calc(50%-1.5rem)]"
            />
            <PaneDropZone
              id="split:bottom"
              zone={{ kind: 'split', edge: 'bottom' }}
              className="inset-x-0 bottom-0 h-[calc(50%-1.25rem)]"
              indicator="inset-x-1 bottom-1 h-[calc(50%-1.5rem)]"
            />
          </>
        }
      >
        {panes.map((pane) => (
          <div
            key={pane.id}
            id={panePanelId(pane.id)}
            role="tabpanel"
            aria-label={pane.title}
            hidden={pane.id !== shown?.id}
            className="flex min-h-0 flex-1 flex-col"
          >
            {pane.children}
          </div>
        ))}
      </SidebarSection>
      <ResizableHandle aria-label="Resize sections" className={HANDLE} />
    </>
  )
}
