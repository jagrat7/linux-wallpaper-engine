import { useId, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { ArrowLeft, Search } from 'lucide-react'
import type { MakerEffectDefinition } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { IconTile } from '@/components/ui/icon-tile'
import { Input } from '@/components/ui/input'
import {
  MAKER_EFFECT_GROUPS,
  groupLabel,
  makerEffectSummary,
  searchMakerEffects,
} from '@/lib/maker'
import { EffectIcon } from './effect-icons'

const COLUMNS = 5

const LOOP_OFFSETS = new Map(
  MAKER_EFFECT_GROUPS.flatMap(({ effects }) => effects).map((effect, index) => [
    effect.id,
    { '--fx-delay': `-${(index * 0.61) % 3}s` } as CSSProperties,
  ]),
)

// Arrow keys move between tiles the way they sit on screen: by one, or by a row
const ARROW_STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -COLUMNS,
  ArrowDown: COLUMNS,
}

// Moves focus between the palette's tiles with the arrow keys
const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
  const step = ARROW_STEPS[event.key]
  if (step === undefined) return
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-slot="icon-tile"]')]
  const index = tiles.findIndex((tile) => tile === document.activeElement)
  if (index === -1) return
  event.preventDefault()
  tiles[Math.min(tiles.length - 1, Math.max(0, index + step))]?.focus()
}

interface EffectPaletteProps {
  /** Adds an effect by its catalog id. */
  onAdd: (effect: string) => void
  onClose: () => void
}

/**
 * Every effect, each tile moving the way the effect would, in the side panel where the layer's
 * settings were. Type to filter and Enter to add the first match; arrow keys move between tiles.
 */
export function EffectPalette({ onAdd, onClose }: EffectPaletteProps) {
  const [query, setQuery] = useState('')
  const [pointed, setPointed] = useState<MakerEffectDefinition | null>(null)
  const groups = searchMakerEffects(query)
  const first = groups[0]?.effects[0]
  const shown = pointed ?? first ?? null
  const descriptionId = useId()

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onClose()
      }}
    >
      <div className="flex items-center gap-1 border-b p-2">
        <IconButton icon={ArrowLeft} size="sm" aria-label="Back to the layer" onClick={onClose} />
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
            aria-hidden
          />
          <Input
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPointed(null)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !first) return
              // Otherwise the Enter goes on to press the new effect's tile, which takes focus
              event.preventDefault()
              onAdd(first.id)
            }}
            placeholder="Search effects"
            aria-label="Search effects"
            aria-describedby={first ? `${descriptionId}-${first.id}` : undefined}
            className="h-8 pl-8"
          />
        </div>
      </div>

      <div
        className="scrollbar-styled min-h-0 flex-1 space-y-3 overflow-y-auto p-2"
        onKeyDown={moveFocus}
      >
        {groups.map(({ group, effects }) => (
          <section key={group} aria-label={groupLabel(group)} className="cv-auto">
            <h4 className="text-muted-foreground px-1 pb-1 text-[10px] font-semibold tracking-wide uppercase">
              {groupLabel(group)}
            </h4>
            <div className="grid grid-cols-5 gap-0.5">
              {effects.map((effect) => (
                <IconTile
                  key={effect.id}
                  icon={<EffectIcon effect={effect.id} />}
                  label={effect.name}
                  aria-label={`Add ${effect.name}`}
                  aria-describedby={`${descriptionId}-${effect.id}`}
                  selected={!pointed && effect === first && query !== ''}
                  style={LOOP_OFFSETS.get(effect.id)}
                  onPointerEnter={() => setPointed(effect)}
                  onFocus={() => setPointed(effect)}
                  onClick={() => onAdd(effect.id)}
                />
              ))}
            </div>
          </section>
        ))}
        <div hidden>
          {groups.flatMap(({ effects }) =>
            effects.map((effect) => (
              <span key={effect.id} id={`${descriptionId}-${effect.id}`}>
                {makerEffectSummary(effect)}
              </span>
            )),
          )}
        </div>
        {groups.length === 0 && (
          <p className="text-muted-foreground py-8 text-center text-xs">No effects match</p>
        )}
      </div>

      <div className="h-16 shrink-0 border-t px-3 py-2 text-xs" aria-hidden>
        {shown && (
          <>
            <p className="font-medium">{shown.name}</p>
            <p className="text-muted-foreground line-clamp-2 leading-4">
              {makerEffectSummary(shown)}
            </p>
          </>
        )}
      </div>
    </div>
  )
}
