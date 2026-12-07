import { useId, useState, type CSSProperties } from 'react'
import { Plus, Search } from 'lucide-react'
import { IconTile } from '@/components/ui/icon-tile'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  MAKER_EFFECT_GROUPS,
  groupLabel,
  makerEffectSummary,
  searchMakerEffects,
} from '@/lib/maker'
import { cn } from '@/lib/utils'
import type { MakerEffectDefinition } from '@wallpaperx/contracts/maker'
import { EffectIcon } from './effect-icons'

const LOOP_OFFSETS = new Map(
  MAKER_EFFECT_GROUPS.flatMap(({ effects }) => effects).map((effect, index) => [
    effect.id,
    { '--fx-delay': `-${(index * 0.61) % 3}s` } as CSSProperties,
  ]),
)

interface EffectPaletteProps {
  onAdd: (effect: string) => void
  /** Effects copy their files from Wallpaper Engine's assets; without them none can be added. */
  disabled?: boolean
  /** A full-width button for a layer with no effects yet, instead of a tile. */
  wide?: boolean
}

/** The Add tile, and the grid of every effect it opens: each one moving the way it would. */
export function EffectPalette({ onAdd, disabled, wide }: EffectPaletteProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState<MakerEffectDefinition | null>(null)
  const groups = searchMakerEffects(query)
  const descriptionId = useId()

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setHovered(null)
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={disabled ? 'Effects need Wallpaper Engine’s assets' : undefined}
          className={cn(
            'text-muted-foreground hover:text-foreground hover:border-foreground/40 focus-visible:ring-ring/50 data-[state=open]:border-primary data-[state=open]:text-foreground border-border flex items-center justify-center rounded-lg border border-dashed transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50',
            wide ? 'w-full gap-2 py-5 text-xs' : 'm-1 aspect-square',
          )}
        >
          <Plus className="size-4" aria-hidden />
          {wide ? 'Add effect' : <span className="sr-only">Add effect</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="left"
        align="start"
        sideOffset={16}
        collisionPadding={12}
        className="flex max-h-(--radix-popover-content-available-height) w-[22rem] flex-col p-0"
      >
        <div className="relative border-b p-2">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-4.5 size-3.5 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setHovered(null)
            }}
            placeholder="Search effects"
            aria-label="Search effects"
            className="h-8 pl-8"
          />
        </div>
        <div className="scrollbar-styled min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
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
                    style={LOOP_OFFSETS.get(effect.id)}
                    onPointerEnter={() => setHovered(effect)}
                    onFocus={() => setHovered(effect)}
                    onClick={() => {
                      onAdd(effect.id)
                      setOpen(false)
                      setQuery('')
                      setHovered(null)
                    }}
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
        <p
          className="text-muted-foreground line-clamp-2 h-12 shrink-0 border-t px-3 py-2 text-xs/4"
          title={hovered ? makerEffectSummary(hovered) : undefined}
        >
          {hovered ? (
            <>
              <span className="text-foreground font-medium">{hovered.name}</span>{' '}
              {makerEffectSummary(hovered)}
            </>
          ) : (
            'Point at an effect to see what it does'
          )}
        </p>
      </PopoverContent>
    </Popover>
  )
}
