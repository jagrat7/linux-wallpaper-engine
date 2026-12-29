import { useRef } from 'react'
import {
  Box,
  ChevronDown,
  Folder,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Loader2,
  MonitorCog,
  Music,
  Plus,
  Scan,
  Sparkles,
  Spline,
  Square,
  Sun,
  Type,
  Video,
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
  /** Adds a layer of a kind; a picture, model or sound one asks for its file first. */
  onAdd: (kind: NewLayerKind) => void
  addingImage: boolean
  /** In a 3D scene, which alone has sprites. */
  space?: boolean
  /** The renderer sees a scene through camera layers. */
  cameras?: boolean
  browse: () => void
}

/** Adds a layer; it spins while a picture or sound is being added. */
export function AddLayerMenu({
  onAdd,
  addingImage,
  browse,
  space = false,
  cameras = false,
}: AddLayerMenuProps) {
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
      <Button
        size="xs"
        className="flex-1"
        variant="outline"
        disabled={addingImage}
        onClick={browse}
      >
        <Plus /> Add asset
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={addingImage}
            aria-label="Quick add"
            title="Quick add"
          >
            <ChevronDown />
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
          <DropdownMenuItem onClick={() => add('video')}>
            <Video className="size-4" />
            Video
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('model')}>
            <Box className="size-4" />
            Puppet or 3D model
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
          {!space && (
            <>
              <DropdownMenuItem onClick={() => add('screen')}>
                <MonitorCog className="size-4" />
                Post-processing
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => add('canvas')}>
                <Scan className="size-4" />
                Full composition
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => add('path')}>
                <Spline className="size-4" />
                Path
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onClick={() => add('light')}>
            <Lightbulb className="size-4" />
            Light
          </DropdownMenuItem>
          {space && (
            <DropdownMenuItem onClick={() => add('sprite')}>
              <Sun className="size-4" />
              Sprite
            </DropdownMenuItem>
          )}
          {cameras && (
            <DropdownMenuItem onClick={() => add('camera')}>
              <Video className="size-4" />
              Camera
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => add('sound')}>
            <Music className="size-4" />
            Sound
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => add('particle')}>
            <Sparkles className="size-4" />
            Particles
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
