import { Eye, EyeOff, Trash2 } from 'lucide-react'
import type { MakerLayer } from '@wallpaperx/contracts/maker'
import { IconButton } from '@/components/ui/icon-button'
import { SortableHandle, SortableItem } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer, layerLabel, removeLayer } from '@/lib/maker'
import { cn } from '@/lib/utils'
import { LAYER_ICONS } from './layer-icons'

// Row actions take no room until the row is hovered or focused, so the name has it
const REVEAL = 'hidden group-focus-within:inline-flex group-hover:inline-flex'

/** One layer in the layer list: drag it, pick it, hide it or remove it. */
export function LayerRow({
  layer,
  selected,
  onSelect,
  change,
  removable,
}: {
  layer: MakerLayer
  selected: boolean
  onSelect: () => void
  change: MakerChange
  removable: boolean
}) {
  const Icon = LAYER_ICONS[layer.kind]
  const label = layerLabel(layer)

  return (
    <SortableItem
      value={String(layer.id)}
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
      {removable && (
        <IconButton
          icon={Trash2}
          size="sm"
          className={REVEAL}
          aria-label={`Remove ${label}`}
          title="Remove"
          onClick={() => change((document) => removeLayer(document, layer.id))}
        />
      )}
    </SortableItem>
  )
}
