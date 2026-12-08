import { useRef } from 'react'
import {
  Folder,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  Plus,
  Sparkles,
  Square,
  Type,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { NewLayerKind } from '@/lib/maker'

interface AddLayerMenuProps {
  /** Adds a layer of a kind; a picture or sound one asks for its file first. */
  onAdd: (kind: NewLayerKind) => void
  /** Why particles cannot be added, when they cannot: they copy Wallpaper Engine's files. */
  particlesUnavailable?: string
  addingImage: boolean
}

/** Adds a layer; it spins while a picture or sound is being added. */
export function AddLayerMenu({ onAdd, particlesUnavailable, addingImage }: AddLayerMenuProps) {
  // A caption is added once the menu has closed, so focus can go to its text and stay: added
  // straight away, it can unfold Effects and move the closing menu under the pointer, which takes
  // focus back. Other kinds put focus nowhere, so it goes back to Add
  const pendingCaption = useRef(false)
  const add = (kind: NewLayerKind) => {
    if (kind === 'text') pendingCaption.current = true
    else onAdd(kind)
  }

  return (
    <div className="flex items-center gap-1">
      {addingImage && (
        <Loader2 className="text-muted-foreground size-3 animate-spin" aria-label="Adding layer" />
      )}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button size="xs" variant="ghost" disabled={addingImage}>
            <Plus />
            Add
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (!pendingCaption.current) return
            pendingCaption.current = false
            event.preventDefault()
            onAdd('text')
          }}
        >
          <DropdownMenuItem onClick={() => add('image')}>
            <ImageIcon className="size-4" />
            Picture
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('solid')}>
            <Square className="size-4" />
            Solid color
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('text')}>
            <Type className="size-4" />
            Caption
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('group')}>
            <Folder className="size-4" />
            Group
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('composition')}>
            <Layers className="size-4" />
            Composition
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('sound')}>
            <Music className="size-4" />
            Sound
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={particlesUnavailable !== undefined}
            onClick={() => add('particle')}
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
