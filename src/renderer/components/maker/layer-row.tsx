import { Eye, EyeOff, Trash2 } from 'lucide-react'
import type { MakerLayer } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, layerLabel } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { LAYER_ICONS } from './layer-icons'

// Row actions stay faint until the row is pointed at, focused or picked
const REVEAL =
  'opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 group-data-selected:opacity-100'

/** One layer in the layer list: drag it, pick it, hide it or remove it. */
export function LayerRow({
  layer,
  selected,
  onSelect,
  change,
  onRemove,
}: {
  layer: MakerLayer
  selected: boolean
  onSelect: () => void
  change: MakerChange
  /** Absent when the layer is the last one, which a wallpaper needs. */
  onRemove?: () => void
}) {
  const Icon = LAYER_ICONS[layer.kind]
  const label = layerLabel(layer)

  return (
    <SortableItem
      value={String(layer.id)}
      data-selected={selected || undefined}
      className={cn(
        'group flex items-center gap-1 rounded-md border py-0.5 pr-0.5 pl-1 transition-colors',
        selected ? 'border-primary/50 bg-primary/10' : 'hover:bg-accent/50 border-transparent',
      )}
    >
      <SortableHandle aria-label={`Move ${label}`} />
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        data-layer={layer.id}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm',
          !layer.visible && 'text-muted-foreground line-through decoration-1',
        )}
      >
        <Icon className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </button>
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
          className={REVEAL}
          aria-label={`Remove ${label}`}
          title="Remove"
          onClick={onRemove}
        />
      )}
    </SortableItem>
  )
}
