import { use, useId, useRef, useState } from 'react'
import { ArrowLeft, CodeXml, Import, Plus, Search } from 'lucide-react'
import type { MakerEffectDefinition } from '@wallpaperx/contracts/maker'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IconButton } from '@/components/ui/icon-button'
import { IconTile } from '@/components/ui/icon-tile'
import { Input } from '@/components/ui/input'
import {
  MAKER_EFFECT_GROUPS,
  effectNote,
  groupLabel,
  makerEffectSummary,
  searchMakerEffects,
} from '@/lib/maker'
import { TextureContext } from '@/hooks/use-mask-painting'
import { EffectIcon } from './effect-icons'
import { OwnEffectsContext } from './own-effects'

const tilesIn = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>('[data-slot="icon-tile"]'),
]

const centre = (tile: HTMLElement) => {
  const rect = tile.getBoundingClientRect()
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

/**
 * The tile an arrow key moves to from `from`: the next or previous one for left and right, and
 * for up and down the nearest tile in the row above or below, as the rows sit on screen.
 */
function tileFrom(tiles: HTMLElement[], from: HTMLElement, key: string): HTMLElement | null {
  const index = tiles.indexOf(from)
  if (key === 'ArrowLeft') return tiles[index - 1] ?? null
  if (key === 'ArrowRight') return tiles[index + 1] ?? null
  const down = key === 'ArrowDown'
  const here = centre(from)
  const rows = tiles
    .map((tile) => ({ tile, ...centre(tile) }))
    .filter(({ y }) => (down ? y > here.y + 4 : y < here.y - 4))
  if (rows.length === 0) return null
  const rowY = down ? Math.min(...rows.map(({ y }) => y)) : Math.max(...rows.map(({ y }) => y))
  const row = rows.filter(({ y }) => Math.abs(y - rowY) < 4)
  return row.reduce((best, next) =>
    Math.abs(next.x - here.x) < Math.abs(best.x - here.x) ? next : best,
  ).tile
}

interface EffectPaletteProps {
  /** Adds an effect by its catalog id. */
  onAdd: (effect: string) => void
  onClose: () => void
}

/**
 * Every effect, in the side panel where the layer's settings were. A tile moves the way the
 * effect would while it is pointed at, focused or the search match. Type to filter and Enter to
 * add the first match; Down enters the tiles, which are one Tab stop, and arrow keys move between
 * them as they sit on screen.
 */
export function EffectPalette({ onAdd, onClose }: EffectPaletteProps) {
  const [query, setQuery] = useState('')
  const [pointed, setPointed] = useState<MakerEffectDefinition | null>(null)
  // The tile Tab lands on: the grid is one stop, and arrow keys move within it
  const [active, setActive] = useState<string | null>(null)
  // The search match is marked only while Enter in the search field would add it
  const [inSearch, setInSearch] = useState(true)
  const searching = query.trim() !== ''
  // A search shows its matches as one grid, best first; otherwise the catalog's groups
  const { effects: own, open } = use(OwnEffectsContext)
  const { canPaint } = use(TextureContext)
  const groups = searching
    ? [{ group: null, effects: searchMakerEffects(query, own) }]
    : [{ group: 'This project', effects: own }, ...MAKER_EFFECT_GROUPS]
  const listed = groups.flatMap((group) => group.effects)
  const first = listed[0]
  // The match Enter adds; only a search picks one out
  const match = searching ? first : undefined
  const tabStop = listed.some((effect) => effect.id === active) ? active : first?.id
  const grid = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  // Describes only a tile that is pointed at, focused or picked out by the search
  const shown = pointed ?? match ?? null
  const descriptionId = useId()

  return (
    // In a short pane the whole palette scrolls, so a row of tiles can always be reached
    <div
      className="scrollbar-styled flex h-full min-h-0 flex-col overflow-y-auto"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b p-2">
        <IconButton icon={ArrowLeft} size="sm" aria-label="Back to the layer" onClick={onClose} />
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            aria-hidden
          />
          <Input
            ref={search}
            autoFocus
            onFocus={() => {
              // Back in the search, the footer describes what Enter would add
              setInSearch(true)
              setPointed(null)
            }}
            onBlur={() => setInSearch(false)}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPointed(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && grid.current) {
                event.preventDefault()
                tilesIn(grid.current)
                  .find((tile) => tile.tabIndex === 0)
                  ?.focus()
                return
              }
              if (event.key !== 'Enter' || !match) return
              // Otherwise the Enter goes on to press the new effect's tile, which takes focus
              event.preventDefault()
              onAdd(match.id)
            }}
            placeholder="Search effects"
            aria-label="Search effects"
            aria-describedby={match ? `${descriptionId}-${match.id}` : undefined}
            className="h-8 pl-8"
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton icon={Plus} size="sm" aria-label="Add your own effect" title="Your own" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => open('new')}>
              <CodeXml />
              Write a new effect…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => open('import')}>
              <Import />
              Import effects…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div
        ref={grid}
        className="scrollbar-styled min-h-28 flex-1 space-y-3 overflow-y-auto p-2"
        onKeyDown={(event) => {
          if (!event.key.startsWith('Arrow') || !(event.target instanceof HTMLElement)) return
          const tiles = tilesIn(event.currentTarget)
          if (!tiles.includes(event.target)) return
          event.preventDefault()
          const next = tileFrom(tiles, event.target, event.key)
          if (next) next.focus()
          // Up from the top row goes back to the search field
          else if (event.key === 'ArrowUp') search.current?.focus()
        }}
      >
        {groups.map(({ group, effects }) => (
          <section
            key={group ?? 'matches'}
            aria-label={group ? groupLabel(group) : 'Matches'}
            hidden={effects.length === 0}
          >
            {group && (
              <h4 className="text-muted-foreground px-1 pb-1 text-[10px] font-semibold tracking-wide uppercase">
                {groupLabel(group)}
              </h4>
            )}
            <div className="grid grid-cols-5 gap-0.5">
              {effects.map((effect) => (
                <IconTile
                  key={effect.id}
                  icon={<EffectIcon effect={effect.id} />}
                  label={effect.name}
                  aria-label={`Add ${effect.name}`}
                  aria-describedby={`${descriptionId}-${effect.id}`}
                  selected={inSearch && effect === match}
                  play={inSearch && effect === match ? 'always' : 'hover'}
                  // Arrowing up shows the group's heading too, not just the tile
                  className="scroll-mt-6"
                  onPointerEnter={() => setPointed(effect)}
                  tabIndex={effect.id === tabStop ? 0 : -1}
                  onFocus={() => {
                    setPointed(effect)
                    setActive(effect.id)
                  }}
                  onClick={() => onAdd(effect.id)}
                />
              ))}
            </div>
          </section>
        ))}
        <div hidden>
          {listed.map((effect) => (
            <span key={effect.id} id={`${descriptionId}-${effect.id}`}>
              {makerEffectSummary(effect)}
              {effectNote(effect.id, canPaint) && ` ${effectNote(effect.id, canPaint)}.`}
            </span>
          ))}
        </div>
        <p role="status" className="sr-only">
          {searching &&
            `${listed.length} ${listed.length === 1 ? 'effect' : 'effects'}${match ? `, Enter adds ${match.name}` : ''}`}
        </p>
        {listed.length === 0 && (
          <p className="text-muted-foreground py-8 text-center text-xs">No effects match</p>
        )}
      </div>

      <div className="h-20 shrink-0 border-t px-3 py-2 text-xs" aria-hidden>
        {shown ? (
          <>
            <p className="font-medium">{shown.name}</p>
            <p className="text-muted-foreground line-clamp-2 leading-4">
              {makerEffectSummary(shown)}
            </p>
            <p className="truncate leading-4">{effectNote(shown.id, canPaint)}</p>
          </>
        ) : (
          <p className="text-muted-foreground">Point at an effect to see what it does</p>
        )}
      </div>
    </div>
  )
}
