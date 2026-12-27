import { useState, type ReactNode, type Ref, type RefObject } from 'react'
import { Tabs } from 'radix-ui'
import { Layers, Settings2 } from 'lucide-react'
import { useDefaultLayout, useGroupRef, type PanelImperativeHandle } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import type { SidePane } from './pane-arrangement'
import { SectionHeading } from './section-heading'
import { HANDLE, SECTION_TITLE, SidebarSection } from './sidebar-section'
import { SidePanes, type SidePanesHandle } from './side-panes'

const TAB =
  'text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground focus-visible:ring-ring/50 flex h-full items-center justify-center gap-1.5 border-b-2 border-transparent px-2 text-xs font-medium outline-none focus-visible:ring-2'

interface WorkspaceProps {
  split: boolean
  panelRef: RefObject<PanelImperativeHandle | null>
  panelOpen: boolean
  onPanelOpen: (open: boolean) => void
  panesRef: Ref<SidePanesHandle>
  properties: SidePane
  position: SidePane
  scene: ReactNode
  layers: ReactNode
  count: number
  add: ReactNode
  children: ReactNode
}

/** Keep the original stacked panels on narrow screens, with their own arrangement and sizes. */
export function EditorWorkspace({
  split,
  panelRef,
  panelOpen,
  onPanelOpen,
  panesRef,
  properties,
  position,
  scene,
  layers,
  count,
  add,
  children,
}: WorkspaceProps) {
  const [tab, setTab] = useState('layers')
  const layout = useDefaultLayout(
    split
      ? { id: 'maker-workspace', panelIds: ['layers', 'preview', 'side'] }
      : { id: 'maker-editor', panelIds: ['preview', 'side'] },
  )
  const sections = useDefaultLayout({ id: split ? 'maker-inspector' : 'maker-panel' })
  const group = useGroupRef()
  const panels = split
    ? [properties, position]
    : [
        { ...properties, defaultSize: '35%' },
        { ...position, defaultSize: '15%' },
        { id: 'scene', title: 'Scene', defaultSize: '15%', minSize: '6rem', children: scene },
      ]

  return (
    <ResizablePanelGroup
      orientation="horizontal"
      defaultLayout={layout.defaultLayout}
      onLayoutChanged={layout.onLayoutChanged}
      className="min-h-0 flex-1"
    >
      {split && (
        <>
          <ResizablePanel
            id="layers"
            defaultSize="16rem"
            minSize="14rem"
            maxSize="36%"
            groupResizeBehavior="preserve-pixel-size"
          >
            <Tabs.Root
              className="bg-sidebar flex h-full min-h-0 flex-col"
              value={tab}
              onValueChange={setTab}
            >
              <Tabs.List
                aria-label="Scene"
                className="border-border/65 flex h-10 shrink-0 items-center gap-1 border-b px-2"
              >
                <Tabs.Trigger value="layers" className={TAB}>
                  <Layers className="size-3.5" />
                  Layers <span className="text-muted-foreground tabular-nums">{count}</span>
                </Tabs.Trigger>
                <Tabs.Trigger value="scene" className={TAB}>
                  <Settings2 className="size-3.5" />
                  Scene options
                </Tabs.Trigger>
              </Tabs.List>
              <Tabs.Content
                value="layers"
                forceMount
                hidden={tab !== 'layers'}
                className="flex min-h-0 flex-1 flex-col outline-none"
              >
                <div className="px-2 py-2">{add}</div>
                {layers}
              </Tabs.Content>
              <Tabs.Content value="scene" className="flex min-h-0 flex-1 flex-col outline-none">
                {scene}
              </Tabs.Content>
            </Tabs.Root>
          </ResizablePanel>
          <ResizableHandle aria-label="Resize layers" className={HANDLE} />
        </>
      )}
      <ResizablePanel
        id="preview"
        minSize={split ? '16rem' : '12rem'}
        className="bg-muted/30 relative flex h-full min-w-0 flex-col"
      >
        {children}
      </ResizablePanel>
      <ResizableHandle aria-label="Resize side panel" className={HANDLE} />
      <ResizablePanel
        id="side"
        panelRef={panelRef}
        defaultSize="20rem"
        minSize="16rem"
        maxSize={split ? '40%' : '55%'}
        collapsible
        groupResizeBehavior="preserve-pixel-size"
        onResize={(size) => onPanelOpen(size.inPixels > 0)}
        className="h-full"
      >
        <aside
          className="bg-sidebar flex h-full min-h-0 flex-col"
          aria-label="Layer inspector"
          hidden={!panelOpen}
        >
          <ResizablePanelGroup
            orientation="vertical"
            groupRef={group}
            defaultLayout={sections.defaultLayout}
            onLayoutChanged={sections.onLayoutChanged}
            className="min-h-0 flex-1"
          >
            <SidePanes split={split} group={group} panesRef={panesRef} panes={panels} />
            {!split && (
              <SidebarSection
                id="layers"
                label="Layers"
                header={
                  <h3 className={SECTION_TITLE}>
                    <SectionHeading title="Layers" count={count} />
                  </h3>
                }
                action={add}
                defaultSize="35%"
                minSize="6rem"
              >
                {layers}
              </SidebarSection>
            )}
          </ResizablePanelGroup>
        </aside>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
