import { useState } from 'react'
import { Copy, Layers, Monitor, MoreVertical, Sparkles, Trash2 } from 'lucide-react'
import { makerLayerEffects, type MakerProject } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { editedAgo, sourceLine } from '@/lib/maker'
import { mediaUrl } from '@/lib/platform'
import { cn } from '@/lib/utils'

interface ProjectCardProps {
  project: MakerProject
  /** Whether the wallpaper is on a screen now. */
  onDesktop?: boolean
  onOpen: () => void
  onCopy: () => void
  onDelete: () => void
  glassClassName?: string
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** A maker project in the Create page's grid: its preview, title and when it was edited. */
export function ProjectCard({
  project,
  onDesktop,
  onOpen,
  onCopy,
  onDelete,
  glassClassName,
}: ProjectCardProps) {
  const { document } = project
  const thumbnail = project.thumbnail ? mediaUrl(project.thumbnail, project.updatedAt) : null
  // A preview that failed to load shows the plain tile; a newer one gets a new URL and tries again
  const [failed, setFailed] = useState<string | null>(null)
  const effects = document.layers.reduce(
    (count, layer) => count + makerLayerEffects(layer).length,
    0,
  )

  return (
    <div
      className={cn(
        'group border-border bg-card has-[>button:focus-visible]:ring-ring/60 relative overflow-hidden rounded-xl border transition-shadow hover:shadow-md has-[>button:focus-visible]:ring-[3px]',
        glassClassName,
      )}
    >
      <button type="button" onClick={onOpen} className="block w-full text-left outline-none">
        <div className="bg-muted relative aspect-video overflow-hidden">
          {thumbnail && thumbnail !== failed && (
            <img
              src={thumbnail}
              onError={() => setFailed(thumbnail)}
              alt=""
              draggable={false}
              className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          )}
          {onDesktop && (
            <span className="bg-background/85 absolute top-2 left-2 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium shadow-sm backdrop-blur">
              <Monitor className="text-primary size-3" aria-hidden />
              On desktop
            </span>
          )}
        </div>
        <div className="px-3 py-2.5 pr-11">
          <h3 className="truncate font-semibold">{document.title}</h3>
          {document.source && (
            <p className="text-muted-foreground truncate text-xs">{sourceLine(document.source)}</p>
          )}
          <p className="text-muted-foreground mt-0.5 flex items-center gap-2.5 text-xs">
            <span>Edited {editedAgo(project.updatedAt)}</span>
            {document.media ? (
              <span>{document.media.kind === 'video' ? 'Video' : 'Web page'}</span>
            ) : (
              <span
                className="flex items-center gap-1"
                title={plural(document.layers.length, 'layer')}
              >
                <Layers className="size-3" aria-hidden />
                <span aria-hidden>{document.layers.length}</span>
                <span className="sr-only">, {plural(document.layers.length, 'layer')}</span>
              </span>
            )}
            {effects > 0 && (
              <span className="flex items-center gap-1" title={plural(effects, 'effect')}>
                <Sparkles className="size-3" aria-hidden />
                <span aria-hidden>{effects}</span>
                <span className="sr-only">, {plural(effects, 'effect')}</span>
              </span>
            )}
          </p>
        </div>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            className="absolute right-1.5 bottom-2.5 size-8"
            aria-label={`More actions for ${document.title}`}
          >
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onCopy}>
            <Copy />
            Save as…
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive hover:text-destructive" onClick={onDelete}>
            <Trash2 className="text-destructive size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
