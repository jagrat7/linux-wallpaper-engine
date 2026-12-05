import { Image as ImageIcon, Plus, Sparkles, Type } from 'lucide-react'
import type { MakerDocument, MakerLayerKind } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sortable } from '@/components/ui/sortable'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { reorderLayers } from '@/lib/maker'
import { LayerRow } from './layer-row'

interface LayerListProps {
  document: MakerDocument
  selected: number | null
  onSelect: (id: number) => void
  change: MakerChange
  /** Adds a layer of a kind; an image one asks for a picture first. */
  onAdd: (kind: MakerLayerKind) => void
  /** Particles copy their files from Wallpaper Engine's assets; without them none can be added. */
  canAddParticles: boolean
  addingImage: boolean
}

/** The project's layers, top first as they stack on screen: pick, order, hide and remove them. */
export function LayerList({
  document,
  selected,
  onSelect,
  change,
  onAdd,
  canAddParticles,
  addingImage,
}: LayerListProps) {
  const layers = document.layers.toReversed()

  return (
    <section className="flex min-h-0 flex-col gap-2" aria-label="Layers">
      <div className="flex items-center justify-between">
        <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          Layers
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
              Image
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAdd('text')}>
              <Type className="size-4" />
              Text
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canAddParticles} onClick={() => onAdd('particle')}>
              <Sparkles className="size-4" />
              Particles
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="scrollbar-styled min-h-0 overflow-y-auto">
        <Sortable
          value={layers.map((layer) => String(layer.id))}
          onValueChange={(ids) => change((current) => reorderLayers(current, ids))}
          className="gap-1"
        >
          {layers.map((layer) => (
            <LayerRow
              key={layer.id}
              layer={layer}
              selected={layer.id === selected}
              onSelect={() => onSelect(layer.id)}
              change={change}
              removable={document.layers.length > 1}
            />
          ))}
        </Sortable>
      </div>
    </section>
  )
}
