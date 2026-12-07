import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerLabel, layerReplacing, removeLayer, reorderLayers, type LayerPart } from '@/lib/maker'
import { LayerRow } from './layer-row'

interface LayerListProps {
  document: MakerDocument
  /** The picked layer's id, if one is picked. */
  selected: number | null
  /** The picked row under the picked layer. */
  part: LayerPart | null
  /** Picks a layer, on one of its rows or, without one, its first. */
  onSelect: (id: number, part?: LayerPart) => void
  change: MakerChange
  /** Opens the effect palette for a picture. */
  onAddEffect: (layerId: number) => void
  /** Why effects cannot be added, when they cannot. */
  effectsUnavailable?: string
  onRemoveEffect: (layerId: number, effectId: number) => void
}

/**
 * The project's layers, top first as they stack on screen, each with the rows that open its
 * settings under it: pick, order, fold, hide and remove them. The picked layer unfolds.
 */
export function LayerList({
  document,
  selected,
  part,
  onSelect,
  change,
  onAddEffect,
  effectsUnavailable,
  onRemoveEffect,
}: LayerListProps) {
  const layers = document.layers.toReversed()
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<ReadonlySet<number>>(
    () => new Set(selected === null ? [] : [selected]),
  )
  const [shown, setShown] = useState(selected)

  // A layer picked anywhere, on the preview too, unfolds to show its rows
  if (selected !== shown) {
    setShown(selected)
    if (selected !== null && !open.has(selected)) setOpen(new Set([...open, selected]))
  }

  const setLayerOpen = (id: number, next: boolean) => {
    const ids = new Set(open)
    if (next) ids.add(id)
    else ids.delete(id)
    setOpen(ids)
  }

  // The layer that takes its place is picked and focused
  const remove = (layer: MakerLayer) => {
    const next = layerReplacing(document, layer.id)
    flushSync(() =>
      change((current) => removeLayer(current, layer.id), { removed: layerLabel(layer) }),
    )
    if (!next) return
    onSelect(next.id)
    list.current?.querySelector<HTMLElement>(`[data-part="${next.id}"]`)?.focus()
  }

  return (
    <div ref={list} className="flex min-h-0 flex-1 flex-col">
      <Sortable
        value={layers.map((layer) => String(layer.id))}
        onValueChange={(ids) => change((current) => reorderLayers(current, ids))}
        className="scrollbar-styled min-h-0 gap-0.5 overflow-y-auto px-2 pb-2"
      >
        {layers.map((layer) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            part={layer.id === selected ? part : null}
            open={open.has(layer.id)}
            onOpenChange={(next) => setLayerOpen(layer.id, next)}
            onSelect={(row) => onSelect(layer.id, row)}
            change={change}
            onRemove={document.layers.length > 1 ? () => remove(layer) : undefined}
            onAddEffect={() => onAddEffect(layer.id)}
            effectsUnavailable={effectsUnavailable}
            onRemoveEffect={(effectId) => onRemoveEffect(layer.id, effectId)}
          />
        ))}
      </Sortable>
    </div>
  )
}
