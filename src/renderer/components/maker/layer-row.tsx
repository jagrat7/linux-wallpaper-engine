import { use } from 'react'
import { ChevronRight, Eye, EyeOff, Lock, LockOpen, Trash2, Volume2, VolumeX } from 'lucide-react'
import { MAKER_FONTS, makerLayerEffects, type MakerLayer } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { Sortable, SortableHandle, SortableItem } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import {
  changeLayer,
  layerKind,
  layerLabel,
  partTitle,
  reorderEffects,
  toggleEffect,
  type LayerPart,
} from '@/lib/maker'
import { SOUND_MODES, soundMode } from '@/lib/maker-media'
import { cn } from '@/lib/utils'
import { EffectRow } from './effect-row'
import { LAYER_ICONS } from './layer-icons'
import { PathContext } from './path-context'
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
  onLock: () => void
  onRemove: () => void
  /** Indented under the group it is in. */
  nested?: boolean
  onRemoveEffect: (effectId: number) => void
}

/**
 * One layer in the layer list, with the rows that open its settings under it: a picture's
 * effects, or a caption's or particle layer's own settings.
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
  onLock,
  onRemoveEffect,
  nested,
}: LayerRowProps) {
  const { editing: editingPath } = use(PathContext)
  const Icon = LAYER_ICONS[layerKind(layer)]
  const label = layerLabel(layer)
  const effects = makerLayerEffects(layer)
  // A sound is muted rather than hidden
  const [show, hide, Shown, Hidden] =
    layer.kind === 'sound'
      ? (['Unmute', 'Mute', Volume2, VolumeX] as const)
      : (['Show', 'Hide', Eye, EyeOff] as const)
  const settingsTag =
    layer.kind === 'text'
      ? `${MAKER_FONTS.find(({ value }) => value === layer.font)?.label ?? 'Font'} · ${layer.pointSize}`
      : layer.kind === 'sound'
        ? `${SOUND_MODES.find(({ value }) => value === soundMode(layer))?.label} · ${Math.round(layer.volume * 100)}%`
        : undefined

  return (
    <SortableItem value={String(layer.id)} className={cn(nested && 'ml-5')}>
      <PartRow
        part={String(layer.id)}
        icon={<Icon className={ROW_ICON} aria-hidden />}
        label={label}
        tag={!open && effects.length > 0 ? `fx ${effects.length}` : undefined}
        dimmed={!layer.visible}
        limits={layer.limits}
        selected={false}
        className={cn(part !== null && 'bg-accent/40')}
        onSelect={() => {
          onOpenChange(true)
          onSelect()
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Delete' && event.key !== 'Backspace') return
          // While this path's points are edited, Delete is for the picked one
          if (editingPath && layer.kind === 'path' && part !== null) return
          event.preventDefault()
          onRemove()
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
              icon={layer.visible ? Shown : Hidden}
              size="sm"
              className={cn(layer.visible && REVEAL)}
              aria-label={`${layer.visible ? hide : show} ${label}`}
              title={layer.visible ? hide : show}
              onClick={() =>
                change((document) =>
                  changeLayer(document, layer.id, (current) => ({
                    ...current,
                    visible: !current.visible,
                  })),
                )
              }
            />
            {layer.kind !== 'sound' && (
              <IconButton
                icon={layer.locked ? Lock : LockOpen}
                size="sm"
                className={cn(!layer.locked && REVEAL)}
                title={layer.locked ? 'Unlock' : 'Lock'}
                aria-label={`${layer.locked ? 'Unlock' : 'Lock'} ${label}`}
                onClick={onLock}
              />
            )}
            <IconButton
              icon={Trash2}
              size="sm"
              className={cn(REVEAL, 'hover:text-destructive')}
              aria-label={`Remove ${label}`}
              title="Remove"
              onClick={onRemove}
            />
          </>
        }
      />

      {open && (
        <div className="border-border/65 mt-0.5 ml-6 space-y-0.5 border-l pl-1">
          <PartRow
            part={`${layer.id}:settings`}
            icon={<Icon className={ROW_ICON} aria-hidden />}
            label={partTitle(layer, 'settings')}
            tag={settingsTag}
            selected={part === 'settings'}
            onSelect={() => onSelect('settings')}
          />
          {effects.length > 0 && (
            <Sortable
              value={effects.map((effect) => String(effect.id))}
              onValueChange={(ids) => change((document) => reorderEffects(document, layer.id, ids))}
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
          )}
        </div>
      )}
    </SortableItem>
  )
}
