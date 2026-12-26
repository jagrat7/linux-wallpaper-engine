import { ImagePlus, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * The first tile of the Create page's grid: starts a wallpaper from a picture, and lights up
 * while one is held over the page.
 */
export function NewProjectTile({
  creating,
  dragging,
  onClick,
}: {
  creating: boolean
  dragging: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={creating}
      className={cn(
        'border-border text-muted-foreground hover:border-primary/60 hover:text-foreground focus-visible:ring-ring/50 flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed transition-colors outline-none focus-visible:ring-[3px] disabled:pointer-events-none',
        dragging && 'border-primary bg-primary/5 text-foreground',
      )}
    >
      {creating ? (
        <Loader2 className="size-6 animate-spin" aria-hidden />
      ) : (
        <ImagePlus className="size-6" aria-hidden />
      )}
      <span className="text-sm font-medium">{creating ? 'Creating…' : 'New wallpaper'}</span>
      {!creating && <span className="text-xs opacity-70">Choose or drop a picture</span>}
    </button>
  )
}
