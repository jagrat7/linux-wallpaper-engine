import { useRef } from 'react'
import { flushSync } from 'react-dom'
import { Image as ImageIcon, Loader2, Plus, Sparkles, Type } from 'lucide-react'
import type { MakerDocument, MakerLayer, MakerLayerKind } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { layerLabel, removeLayer, reorderLayers } from '@/lib/maker'
import { LayerRow } from './layer-row'

interface LayerListProps {
  document: MakerDocument
  selected: number | null
  onSelect: (id: number) => void
  change: MakerChange
  /** Adds a layer of a kind; an image one asks for a picture first. */
  onAdd: (kind: MakerLayerKind) => void
  /** Why particles cannot be added, when they cannot: they copy Wallpaper Engine's files. */
  particlesUnavailable?: string
  addingImage: boolean
}

/** The project's layers, top first as they stack on screen: pick, order, hide and remove them. */
export function LayerList({
  document,
  selected,
  onSelect,
  change,
  onAdd,
  particlesUnavailable,
  addingImage,
}: LayerListProps) {
  const layers = document.layers.toReversed()
  const section = useRef<HTMLElement>(null)

  // The layer below takes its place, picked and focused, or the one above when it was last
  const remove = (layer: MakerLayer) => {
    const index = layers.indexOf(layer)
    const next = layers[index + 1] ?? layers[index - 1]
    flushSync(() =>
      change((current) => removeLayer(current, layer.id), { removed: layerLabel(layer) }),
    )
    if (!next) return
    onSelect(next.id)
    section.current?.querySelector<HTMLElement>(`[data-layer="${next.id}"]`)?.focus()
  }

  return (
    <section ref={section} className="flex min-h-0 flex-col gap-1.5" aria-label="Layers">
      <div className="flex min-h-7 items-center justify-between px-3 pt-2">
        <h3 className="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
          Layers
          {addingImage && <Loader2 className="size-3 animate-spin" aria-label="Adding picture" />}
        </h3>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost" disabled={addingImage}>
              <Plus />
              Add
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onAdd('image')}>
              <ImageIcon className="size-4" />
              Picture
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAdd('text')}>
              <Type className="size-4" />
              Caption
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={particlesUnavailable !== undefined}
              onClick={() => onAdd('particle')}
              className="items-start"
            >
              <Sparkles className="mt-0.5 size-4" />
              <span>
                Particles
                {particlesUnavailable && (
                  <span className="text-muted-foreground block max-w-48 text-xs">
                    {particlesUnavailable}
                  </span>
                )}
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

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
    </section>
  )
}
