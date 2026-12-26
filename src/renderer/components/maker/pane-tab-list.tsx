import { FoldArrow } from './fold-arrow'
import type { SidePane } from './pane-arrangement'
import { PaneTab } from './pane-tab'
import { useSectionFold } from './sidebar-section'

const LIST = new Intl.ListFormat('en', { type: 'conjunction' })

/** Names the panes sharing a section, as in “Effects, Position & size, and Scene”. */
export const paneTitles = (panes: SidePane[]) => LIST.format(panes.map((pane) => pane.title))

/** The id of a pane's tab panel while panes share a section. */
export const panePanelId = (id: string) => `side-pane-${id}`

interface PaneTabListProps {
  panes: SidePane[]
  shown: string
  onSelect: (id: string) => void
}

/** The header of a section panes share: its fold arrow, then a tab for each pane. */
export function PaneTabList({ panes, shown, onSelect }: PaneTabListProps) {
  const fold = useSectionFold()
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <button
        type="button"
        aria-expanded={!fold.folded}
        aria-controls={fold.contentId}
        aria-label={`${fold.folded ? 'Unfold' : 'Fold'} ${paneTitles(panes)}`}
        onClick={fold.toggle}
        className="hover:bg-muted focus-visible:ring-ring/50 flex size-7 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2"
      >
        <FoldArrow folded={fold.folded} />
      </button>
      <div role="tablist" className="flex min-w-0 items-center gap-1">
        {panes.map((pane) => (
          <PaneTab
            key={pane.id}
            pane={pane}
            selected={pane.id === shown}
            panelId={panePanelId(pane.id)}
            onSelect={() => onSelect(pane.id)}
          />
        ))}
      </div>
    </div>
  )
}
