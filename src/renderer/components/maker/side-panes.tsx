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
  moves,
  rearrangedLayout,
  saveArrangement,
  savedArrangement,
  sectionId,
  toNextZone,
  zoneUnder,
  type Arrangement,
  type PaneSection,
  type SidePane,
  type Zone,
} from './pane-arrangement'
import { PaneDropContext } from './pane-drop-zone'
import { PaneHeader } from './pane-header'
import { SectionDropZones } from './section-drop-zones'
import { HANDLE, SidebarSection, type SectionHandle } from './sidebar-section'
import { TabbedPanes } from './tabbed-panes'

/** Lets the editor bring a pane into view: unfolded, and its tab picked when it shares a section. */
export interface SidePanesHandle {
  show: (id: string) => void
}

interface SidePanesProps {
  panes: SidePane[]
  split?: boolean
  /** The resizable group the panes sit in, whose sizes carry over when panes move. */
  group: RefObject<GroupImperativeHandle | null>
  panesRef?: Ref<SidePanesHandle>
}

/**
 * The side panel's movable panes, as sections of a vertical `ResizablePanelGroup`, each followed
 * by its resize line. Dragging a pane's header or tab onto another section's header adds it there
 * as a tab, onto a tab takes that tab's place, and onto a section's top or bottom half gives it a
 * section of its own above or below. Every section folds from its header, and the arrangement is
 * kept across projects and restarts.
 */
export function SidePanes({ panes, group, panesRef, split = false }: SidePanesProps) {
  const key = split ? 'maker-inspector-arrangement' : undefined
  const ids = panes.map((pane) => pane.id)
  const [arrangement, setArrangement] = useState(() => savedArrangement(ids, key))
  const [dragging, setDragging] = useState<string | null>(null)
  const sections = useRef(new Map<string, SectionHandle>())
  // Sizes to give the sections once a move has rendered them
  const [pendingLayout, setPendingLayout] = useState<Layout | null>(null)
  const byId = new Map(panes.map((pane) => [pane.id, pane]))
  const titleOf = (id: unknown) => byId.get(String(id))?.title ?? 'Section'
  const lands = (zone: Zone) => dragging !== null && moves(arrangement, dragging, zone)
  const sectionRef = (section: PaneSection) => (handle: SectionHandle | null) => {
    if (handle) sections.current.set(sectionId(section), handle)
    else sections.current.delete(sectionId(section))
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: toNextZone,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Tab'] },
    }),
  )

  const save = (next: Arrangement) => {
    setArrangement(next)
    saveArrangement(next, key)
  }

  const rearrange = (next: Arrangement) => {
    const layout = group.current?.getLayout()
    if (layout) setPendingLayout(rearrangedLayout(layout, arrangement, next))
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

  // Shows a pane's tab, and unfolds its section
  const show = (id: string) => {
    const section = arrangement.sections.find(({ panes: shared }) => shared.includes(id))
    if (!section) return
    if (section.tab !== id) {
      save({
        sections: arrangement.sections.map((each) =>
          each === section ? { ...each, tab: id } : each,
        ),
      })
    }
    sections.current.get(sectionId(section))?.unfold()
  }
  useImperativeHandle(panesRef, () => ({ show }))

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
      <PaneDropContext value={lands}>
        {arrangement.sections.map((section, index) => {
          const divider = !split || index < arrangement.sections.length - 1
          const shared = section.panes.flatMap((id) => byId.get(id) ?? [])
          const [pane] = shared
          if (!pane) return null
          if (shared.length > 1) {
            return (
              <TabbedPanes
                key={sectionId(section)}
                section={section}
                divider={divider}
                panes={shared}
                sectionRef={sectionRef(section)}
                onSelect={show}
              />
            )
          }
          return (
            <Fragment key={pane.id}>
              <SidebarSection
                id={pane.id}
                label={pane.title}
                header={<PaneHeader pane={pane} />}
                action={pane.action}
                defaultSize={pane.defaultSize}
                minSize={pane.minSize}
                foldable
                sectionRef={sectionRef(section)}
                overlay={<SectionDropZones section={section} />}
              >
                {pane.children}
              </SidebarSection>
              {divider && <ResizableHandle aria-label="Resize sections" className={HANDLE} />}
            </Fragment>
          )
        })}
      </PaneDropContext>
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
