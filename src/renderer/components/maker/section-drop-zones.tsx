import { sectionId, type PaneSection } from './pane-arrangement'
import { PaneDropZone } from './pane-drop-zone'

/**
 * Where a dragged pane can land on a section: its header, to join it as a tab, and its top and
 * bottom halves, to sit above or below it.
 */
export function SectionDropZones({ section }: { section: PaneSection }) {
  const id = sectionId(section)
  return (
    <>
      <PaneDropZone
        id={`merge:${id}`}
        zone={{ kind: 'merge', target: section.tab }}
        className="inset-x-0 top-0 h-10"
        indicator="inset-x-1 top-1 h-8"
      />
      <PaneDropZone
        id={`top:${id}`}
        zone={{ kind: 'split', target: section.tab, edge: 'top' }}
        className="inset-x-0 top-10 h-[calc(50%-1.25rem)]"
        indicator="inset-x-1 top-10 h-[calc(50%-1.5rem)]"
      />
      <PaneDropZone
        id={`bottom:${id}`}
        zone={{ kind: 'split', target: section.tab, edge: 'bottom' }}
        className="inset-x-0 bottom-0 h-[calc(50%-1.25rem)]"
        indicator="inset-x-1 bottom-1 h-[calc(50%-1.5rem)]"
      />
    </>
  )
}
