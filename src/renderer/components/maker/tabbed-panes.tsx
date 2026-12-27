import type { Ref } from 'react'
import { ResizableHandle } from '@/components/ui/resizable'
import { sectionId, type PaneSection, type SidePane } from './pane-arrangement'
import { PaneTabList, panePanelId, paneTitles } from './pane-tab-list'
import { SectionDropZones } from './section-drop-zones'
import { HANDLE, SidebarSection, type SectionHandle } from './sidebar-section'

interface TabbedPanesProps {
  section: PaneSection
  divider: boolean
  /** The section's panes, left first. */
  panes: SidePane[]
  sectionRef: Ref<SectionHandle>
  onSelect: (id: string) => void
}

/** Panes sharing one section as tabs, followed by its resize line. */
export function TabbedPanes({ section, panes, sectionRef, onSelect, divider }: TabbedPanesProps) {
  const shown = panes.find((pane) => pane.id === section.tab) ?? panes[0]
  // Before any size is kept, it starts as tall as the panes would be stacked
  const stacked = panes.reduce((sum, pane) => sum + Number.parseFloat(pane.defaultSize), 0)

  return (
    <>
      <SidebarSection
        id={sectionId(section)}
        label={paneTitles(panes)}
        header={<PaneTabList panes={panes} shown={shown?.id ?? ''} onSelect={onSelect} />}
        action={shown?.action}
        defaultSize={Number.isFinite(stacked) && stacked > 0 ? `${stacked}%` : '65%'}
        minSize="8rem"
        foldable
        divided
        sectionRef={sectionRef}
        overlay={<SectionDropZones section={section} />}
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
      {divider && <ResizableHandle aria-label="Resize sections" className={HANDLE} />}
    </>
  )
}
