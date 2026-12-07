import type { ReactNode } from 'react'
import { ChevronRight, Eye, EyeOff, Move, Plus, Trash2 } from 'lucide-react'
import { MAKER_FONTS, type MakerLayer } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { Sortable, SortableHandle, SortableItem } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  changeLayer,
  layerLabel,
  partTitle,
  reorderEffects,
  toggleEffect,
  type LayerPart,
} from '@/lib/maker'
import { cn } from '@/lib/utils'
import { EffectRow } from './effect-row'
import { LAYER_ICONS } from './layer-icons'
import { PartRow, REVEAL } from './part-row'

const ROW_ICON = 'text-muted-foreground size-3.5 shrink-0'

interface LayerRowProps {
  layer: MakerLayer
  /** The picked row under this layer, while this layer is the picked one. */
  part: LayerPart | null
  /** Whether the rows under the layer show. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Picks the layer, on one of its rows or, without one, its first. */
  onSelect: (part?: LayerPart) => void
  change: MakerChange
  /** Absent when the layer is the last one, which a wallpaper needs. */
  onRemove?: () => void
  /** Opens the effect palette for a picture. */
  onAddEffect: () => void
  /** Why effects cannot be added, when they cannot. */
  effectsUnavailable?: string
  onRemoveEffect: (effectId: number) => void
}

/**
 * One layer in the layer list, with the rows that open its settings under it: a picture's
 * position and its effects, or a caption's or particle layer's own settings and position.
 * The layer drags as a whole; a picture's effects drag among themselves.
 */
export function LayerRow({
  layer,
  part,
  open,
  onOpenChange,
  onSelect,
  change,
  onRemove,
  onAddEffect,
  effectsUnavailable,
  onRemoveEffect,
}: LayerRowProps) {
  const Icon = LAYER_ICONS[layer.kind]
  const label = layerLabel(layer)
  const effects = layer.kind === 'image' ? layer.effects : []
  const own = (row: LayerPart, icon: ReactNode, tag?: string) => (
    <PartRow
      part={`${layer.id}:${row}`}
      icon={icon}
      label={partTitle(layer, row)}
      tag={tag}
      selected={part === row}
      onSelect={() => onSelect(row)}
    />
  )
  const position = own('position', <Move className={ROW_ICON} aria-hidden />)

  return (
    <SortableItem value={String(layer.id)}>
      <PartRow
        part={String(layer.id)}
        icon={<Icon className={ROW_ICON} aria-hidden />}
        label={label}
        tag={!open && effects.length > 0 ? `fx ${effects.length}` : undefined}
        dimmed={!layer.visible}
        selected={false}
        className={cn(part !== null && 'bg-accent/40')}
        onSelect={() => {
          onOpenChange(true)
          onSelect()
        }}
        handle={
          <>
            <SortableHandle aria-label={`Move ${label}`} />
            <button
              type="button"
              aria-expanded={open}
              aria-label={open ? `Fold ${label}` : `Unfold ${label}`}
              onClick={() => onOpenChange(!open)}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -ml-1 flex size-5 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-2"
            >
              <ChevronRight
                className={cn('size-3.5 transition-transform', open && 'rotate-90')}
                aria-hidden
              />
            </button>
          </>
        }
        actions={
          <>
            <IconButton
              icon={layer.visible ? Eye : EyeOff}
              size="sm"
              className={cn(layer.visible && REVEAL)}
              aria-label={layer.visible ? `Hide ${label}` : `Show ${label}`}
              title={layer.visible ? 'Hide' : 'Show'}
              onClick={() =>
                change((document) =>
                  changeLayer(document, layer.id, (current) => ({
                    ...current,
                    visible: !current.visible,
                  })),
                )
              }
            />
            {onRemove && (
              <IconButton
                icon={Trash2}
                size="sm"
                className={cn(REVEAL, 'hover:text-destructive')}
                aria-label={`Remove ${label}`}
                title="Remove"
                onClick={onRemove}
              />
            )}
          </>
        }
      />

      {open && (
        <div className="border-border/65 mt-0.5 ml-[2.375rem] space-y-0.5 border-l pl-1">
          {layer.kind === 'image' && (
            <>
              {position}
              <Sortable
                value={effects.map((effect) => String(effect.id))}
                onValueChange={(ids) =>
                  change((document) => reorderEffects(document, layer.id, ids))
                }
                className="gap-0.5"
              >
                {effects.map((instance) => (
                  <EffectRow
                    key={instance.id}
                    layerId={layer.id}
                    instance={instance}
                    selected={part === instance.id}
                    onSelect={() => onSelect(instance.id)}
                    onToggle={() =>
                      change((document) => toggleEffect(document, layer.id, instance.id))
                    }
                    onRemove={() => onRemoveEffect(instance.id)}
                  />
                ))}
              </Sortable>
              <PartRow
                part={`${layer.id}:add`}
                icon={<Plus className={ROW_ICON} aria-hidden />}
                label="Add effect"
                selected={false}
                unavailable={effectsUnavailable}
                onSelect={onAddEffect}
                className="text-muted-foreground hover:text-foreground"
              />
            </>
          )}
          {layer.kind === 'text' &&
            own(
              'settings',
              <Icon className={ROW_ICON} aria-hidden />,
              `${MAKER_FONTS.find(({ value }) => value === layer.font)?.label ?? 'Font'} · ${layer.pointSize}`,
            )}
          {layer.kind === 'particle' && own('settings', <Icon className={ROW_ICON} aria-hidden />)}
          {layer.kind !== 'image' && position}
        </div>
      )}
    </SortableItem>
  )
}
