import { useRef } from 'react'
import { flushSync } from 'react-dom'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerLabel, layerReplacing, removeLayer, reorderLayers } from '@/lib/maker'
import { LayerRow } from './layer-row'

interface LayerListProps {
  document: MakerDocument
  /** The picked layer's id, if one is picked. */
  selected: number | null
  onSelect: (id: number) => void
  change: MakerChange
}

/**
 * The project's layers, top first as they stack on screen: pick, order, hide and remove them.
 */
export function LayerList({ document, selected, onSelect, change }: LayerListProps) {
  const layers = document.layers.toReversed()
  const list = useRef<HTMLDivElement>(null)

  // The layer that takes its place is picked and focused
  const remove = (layer: MakerLayer) => {
    const next = layerReplacing(document, layer.id)
    flushSync(() =>
      change((current) => removeLayer(current, layer.id), { removed: layerLabel(layer) }),
    )
    if (!next) return
    onSelect(next.id)
    list.current?.querySelector<HTMLElement>(`[data-layer="${next.id}"]`)?.focus()
  }

  return (
    <div ref={list} className="flex min-h-0 flex-1 flex-col">
      <Sortable
        value={layers.map((layer) => String(layer.id))}
        onValueChange={(ids) => change((current) => reorderLayers(current, ids))}
        className="scrollbar-styled min-h-0 gap-1 overflow-y-auto px-2 pb-2"
      >
        {layers.map((layer) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            selected={layer.id === selected}
            onSelect={() => onSelect(layer.id)}
            change={change}
            onRemove={document.layers.length > 1 ? () => remove(layer) : undefined}
          />
        ))}
      </Sortable>
    </div>
  )
}
