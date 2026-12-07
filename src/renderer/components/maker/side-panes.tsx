import {
  Fragment,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core'
import type { GroupImperativeHandle, Layout } from 'react-resizable-panels'
import { ResizableHandle } from '@/components/ui/resizable'
import {
  describeZone,
  dropped,
  isZone,
  rearrangedLayout,
  saveArrangement,
  savedArrangement,
  toNextZone,
  zoneUnder,
  type Arrangement,
  type SidePane,
} from './pane-arrangement'
import { PaneDropZone } from './pane-drop-zone'
import { PaneHeader } from './pane-header'
import { HANDLE, SidebarSection, type SectionHandle } from './sidebar-section'
import { TabbedPanes } from './tabbed-panes'

/** Lets the editor bring a pane into view: unfolded, and its tab picked when the panes share one. */
export interface SidePanesHandle {
  show: (id: string) => void
}

interface SidePanesProps {
  panes: SidePane[]
  /** The resizable group the panes sit in, whose sizes carry over when they merge or split. */
  group: RefObject<GroupImperativeHandle | null>
  panesRef?: Ref<SidePanesHandle>
}

/**
 * The side panel's movable panes, as sections of a vertical `ResizablePanelGroup`, each followed
 * by its resize line. Dragging a pane's header onto the other's header puts them in one section
 * as tabs, and onto the rest of the other pane swaps them. Dragging a tab onto the top or bottom
 * half of that section splits them again, and onto the other tab swaps the tabs. Every
 * arrangement folds from its header, and it is kept across projects and restarts.
 */
export function SidePanes({ panes, group, panesRef }: SidePanesProps) {
  const ids = panes.map((pane) => pane.id)
  const [arrangement, setArrangement] = useState(() => savedArrangement(ids))
  const [dragging, setDragging] = useState<string | null>(null)
  const sections = useRef(new Map<string, SectionHandle>())
  const tabbedSection = useRef<SectionHandle>(null)
  // Sizes to give the sections once a merge or split has rendered them
  const [pendingLayout, setPendingLayout] = useState<Layout | null>(null)
  const byId = new Map(panes.map((pane) => [pane.id, pane]))
  const ordered = arrangement.order.flatMap((id) => byId.get(id) ?? [])
  const titleOf = (id: unknown) => byId.get(String(id))?.title ?? 'Section'

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: toNextZone,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Tab'] },
    }),
  )

  const save = (next: Arrangement) => {
    setArrangement(next)
    saveArrangement(next)
  }

  const rearrange = (next: Arrangement) => {
    const layout = group.current?.getLayout()
    if (layout) setPendingLayout(rearrangedLayout(layout, ids, arrangement, next))
    save(next)
  }

  // The group takes the new sections in its own effects, so the sizes wait a frame for them
  useEffect(() => {
    const frame =
      pendingLayout &&
      requestAnimationFrame(() => {
        group.current?.setLayout(pendingLayout)
        setPendingLayout(null)
      })
    return () => {
      if (frame) cancelAnimationFrame(frame)
    }
  }, [pendingLayout, group])

  useImperativeHandle(panesRef, () => ({
    show: (id) => {
      if (!arrangement.tabbed) {
        sections.current.get(id)?.unfold()
        return
      }
      if (arrangement.tab !== id) save({ ...arrangement, tab: id })
      tabbedSection.current?.unfold()
    },
  }))

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null)
    const zone = over?.data.current
    if (isZone(zone)) rearrange(dropped(arrangement, String(active.id), zone))
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${titleOf(active.id)}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`,
    onDragOver: ({ active, over }) => {
      const zone = over?.data.current
      return isZone(zone) ? `${titleOf(active.id)} is over ${describeZone(zone, titleOf)}.` : ''
    },
    onDragEnd: ({ active, over }) =>
      over ? `Dropped ${titleOf(active.id)}.` : `${titleOf(active.id)} was not moved.`,
    onDragCancel: ({ active }) => `Cancelled. ${titleOf(active.id)} was not moved.`,
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={zoneUnder}
      accessibility={{ announcements }}
      onDragStart={({ active }) => setDragging(String(active.id))}
      onDragCancel={() => setDragging(null)}
      onDragEnd={onDragEnd}
    >
      {arrangement.tabbed ? (
        <TabbedPanes
          panes={ordered}
          tab={arrangement.tab}
          sectionRef={tabbedSection}
          onSelect={(id) => {
            if (id !== arrangement.tab) save({ ...arrangement, tab: id })
            tabbedSection.current?.unfold()
          }}
        />
      ) : (
        ordered.map((pane, index) => (
          <Fragment key={pane.id}>
            <SidebarSection
              id={pane.id}
              label={pane.title}
              header={<PaneHeader pane={pane} />}
              action={pane.action}
              defaultSize={pane.defaultSize}
              minSize={pane.minSize}
              foldable
              sectionRef={(handle) => {
                if (handle) sections.current.set(pane.id, handle)
                else sections.current.delete(pane.id)
              }}
              overlay={
                <>
                  <PaneDropZone
                    id={`merge:${pane.id}`}
                    zone={{ kind: 'merge', target: pane.id }}
                    className="inset-x-0 top-0 h-10"
                    indicator="inset-x-1 top-1 h-8"
                  />
                  <PaneDropZone
                    id={`move:${pane.id}`}
                    zone={{ kind: 'move', target: pane.id }}
                    className="inset-x-0 top-10 bottom-0"
                    // The dragged pane takes this one's place, so the mark sits on the side it lands
                    indicator={
                      dragging !== null && arrangement.order.indexOf(dragging) < index
                        ? 'inset-x-1 bottom-1 h-1/2'
                        : 'inset-x-1 top-1 h-1/2'
                    }
                  />
                </>
              }
            >
              {pane.children}
            </SidebarSection>
            <ResizableHandle aria-label="Resize sections" className={HANDLE} />
          </Fragment>
        ))
      )}
      {createPortal(
        <DragOverlay dropAnimation={null}>
          {dragging && (
            <div className="bg-popover text-popover-foreground w-max rounded-md border px-2 py-1 text-xs font-semibold tracking-wide uppercase shadow-lg">
              {titleOf(dragging)}
            </div>
          )}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  )
}
