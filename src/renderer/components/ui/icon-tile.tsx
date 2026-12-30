import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface IconTileProps extends ComponentProps<'button'> {
  icon: ReactNode
  label?: string
  selected?: boolean
  /** Turned off: faded, and the icon holds still. */
  dimmed?: boolean
  /** When an animated icon moves: always, only while hovered or focused, or never. */
  play?: 'always' | 'hover' | 'never'
}

/** A square button led by its icon, with a short name under it, for pickers and strips. */
function IconTile({
  icon,
  label,
  selected,
  dimmed,
  play = 'always',
  className,
  ...props
}: IconTileProps) {
  return (
    <button
      type="button"
      // Props first: a wrapper such as SortableHandle passes its own data-slot
      {...props}
      data-slot="icon-tile"
      data-play={dimmed ? 'never' : play}
      data-selected={selected || undefined}
      data-dimmed={dimmed || undefined}
      className={cn(
        'group/tile hover:bg-accent/60 focus-visible:ring-ring/50 data-selected:bg-accent flex w-full min-w-0 flex-col items-center gap-1 rounded-lg p-1 text-center transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
    >
      <span className="bg-muted/60 ring-foreground/10 group-hover/tile:ring-foreground/25 group-data-selected/tile:ring-primary relative flex aspect-square w-full items-center justify-center rounded-md p-0.5 ring-1 transition-[box-shadow,opacity] group-data-dimmed/tile:opacity-40 group-data-selected/tile:ring-2 [&>svg]:size-full [&>svg]:transition-transform group-hover/tile:[&>svg]:scale-105">
        {icon}
      </span>
      {label && (
        <span className="text-muted-foreground group-hover/tile:text-foreground group-data-selected/tile:text-accent-foreground line-clamp-2 min-h-[2lh] w-full text-[10px] leading-tight break-words">
          {label}
        </span>
      )}
    </button>
  )
}

export { IconTile, type IconTileProps }
