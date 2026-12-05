import { useState } from 'react'
import { Layers, MoreVertical, Sparkles, Trash2 } from 'lucide-react'
import type { MakerProject } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { mediaUrl } from '@/lib/platform'
import { cn } from '@/lib/utils'

interface ProjectCardProps {
  project: MakerProject
  onOpen: () => void
  onDelete: () => void
  glassClassName?: string
}

/** A maker project in the Create page's grid: its preview and title; opens the editor. */
export function ProjectCard({ project, onOpen, onDelete, glassClassName }: ProjectCardProps) {
  const { document } = project
  const thumbnail = project.thumbnail ? mediaUrl(project.thumbnail, project.updatedAt) : null
  // A preview that failed to load shows the plain tile; a newer one gets a new URL and tries again
  const [failed, setFailed] = useState<string | null>(null)
  const effects = document.layers.reduce(
    (count, layer) => count + (layer.kind === 'image' ? layer.effects.length : 0),
    0,
  )

  return (
    <div
      className={cn(
        'group border-border bg-card relative overflow-hidden rounded-xl border transition-shadow hover:shadow-md',
        glassClassName,
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left focus-visible:outline-none"
        aria-label={`Edit ${document.title}`}
      >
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
        </div>
        <div className="flex items-center gap-3 px-3 py-2.5 pr-11">
          <h3 className="min-w-0 flex-1 truncate font-semibold">{document.title}</h3>
          <span className="text-muted-foreground flex shrink-0 items-center gap-2.5 text-xs">
            <span className="flex items-center gap-1" title="Layers">
              <Layers className="size-3.5" aria-hidden />
              {document.layers.length}
            </span>
            {effects > 0 && (
              <span className="flex items-center gap-1" title="Effects">
                <Sparkles className="size-3.5" aria-hidden />
                {effects}
              </span>
            )}
          </span>
        </div>
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            className="absolute right-1.5 bottom-1 size-8"
            aria-label={`More actions for ${document.title}`}
          >
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="text-destructive hover:text-destructive" onClick={onDelete}>
            <Trash2 className="text-destructive size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
