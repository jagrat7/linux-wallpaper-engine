import { Image as ImageIcon, Loader2, Plus, Sparkles, Type } from 'lucide-react'
import type { MakerLayerKind } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface AddLayerMenuProps {
  /** Adds a layer of a kind; an image one asks for a picture first. */
  onAdd: (kind: MakerLayerKind) => void
  /** Why particles cannot be added, when they cannot: they copy Wallpaper Engine's files. */
  particlesUnavailable?: string
  addingImage: boolean
}

/** Adds a picture, caption or particle layer; it spins while a picture is being added. */
export function AddLayerMenu({ onAdd, particlesUnavailable, addingImage }: AddLayerMenuProps) {
  return (
    <div className="flex items-center gap-1">
      {addingImage && (
        <Loader2
          className="text-muted-foreground size-3 animate-spin"
          aria-label="Adding picture"
        />
      )}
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
  )
}
