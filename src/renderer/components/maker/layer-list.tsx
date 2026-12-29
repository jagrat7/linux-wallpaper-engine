import { useRef, useState } from 'react'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerGroup, reorderLayers, type LayerPart } from '@/lib/maker'
import { LayerMenu, type LayerActions } from './layer-menu'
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
  actions: LayerActions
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
  actions,
  onRemoveEffect,
}: LayerListProps) {
  const layers = document.layers.toReversed()
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<ReadonlySet<number>>(
    () => new Set(selected === null ? [] : [selected]),
  )
  const [shown, setShown] = useState({ selected, part })

  // A layer or row picked anywhere, on the preview or in the Effects pane too, unfolds its layer,
  // so a new effect's row is there to take focus
  if (selected !== shown.selected || part !== shown.part) {
    setShown({ selected, part })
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
    const next = layers[layers.indexOf(layer) + 1] ?? layers[layers.indexOf(layer) - 1]
    actions.remove(layer)
    if (next) list.current?.querySelector<HTMLElement>(`[data-part="${next.id}"]`)?.focus()
  }

  return (
    <div ref={list} className="flex min-h-0 flex-1 flex-col">
      {!layers.length && (
        <p className="text-muted-foreground px-4 py-6 text-center text-xs">
          Add an asset or drop a picture on the canvas to start.
        </p>
      )}
      <Sortable
        value={layers.map((layer) => String(layer.id))}
        onValueChange={(ids) => change((current) => reorderLayers(current, ids))}
        className="scrollbar-styled min-h-0 gap-0.5 overflow-y-auto px-2 pb-2"
      >
        {layers.map((layer) => (
          <LayerMenu
            key={layer.id}
            document={document}
            layer={layer}
            actions={actions}
            change={change}
            onPick={() => onSelect(layer.id)}
          >
            <LayerRow
              layer={layer}
              part={layer.id === selected ? part : null}
              open={open.has(layer.id)}
              onOpenChange={(next) => setLayerOpen(layer.id, next)}
              onSelect={(row) => onSelect(layer.id, row)}
              change={change}
              onRemove={() => remove(layer)}
              onLock={() => actions.lock(layer)}
              onRemoveEffect={(effectId) => onRemoveEffect(layer.id, effectId)}
              nested={layerGroup(layer) !== undefined}
            />
          </LayerMenu>
        ))}
      </Sortable>
    </div>
  )
}
