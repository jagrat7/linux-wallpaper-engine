import type { KeyboardEvent, ReactNode } from 'react'
import { PencilOff } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Row actions yield their space to the label until the row is pointed at, focused or picked. */
export const REVEAL =
  'max-w-0 overflow-hidden opacity-0 group-focus-within:max-w-7 group-focus-within:opacity-100 group-hover:max-w-7 group-hover:opacity-100 group-data-selected:max-w-7 group-data-selected:opacity-100'

interface PartRowProps {
  /** Names the row in `data-part`, so focus can move to it. */
  part: string
  icon: ReactNode
  label: string
  /** A short summary at the end, such as a caption's font and size. */
  tag?: string
  selected: boolean
  /** Crossed out, for something hidden. */
  dimmed?: boolean
  /** What can't be edited of it; marks the row, and shows on hover. */
  limits?: readonly string[]
  onSelect: () => void
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void
  /** Why the row can't be picked, when it can't; shown on hover. */
  unavailable?: string
  /** A drag handle at the start; rows without one keep its space, so their icons line up. */
  handle?: ReactNode
  /** Buttons at the end, such as show and remove. */
  actions?: ReactNode
  className?: string
}

/** One row in the layer list: a layer, or a row under it that opens settings when picked. */
export function PartRow({
  part,
  icon,
  label,
  tag,
  selected,
  dimmed,
  limits,
  onSelect,
  onKeyDown,
  unavailable,
  handle,
  actions,
  className,
}: PartRowProps) {
  return (
    <div
      data-selected={selected || undefined}
      className={cn(
        'group flex h-8 items-center gap-1 rounded-md border pr-0.5 pl-1 transition-colors',
        selected ? 'border-primary/50 bg-primary/10' : 'hover:bg-accent/50 border-transparent',
        className,
      )}
    >
      {handle ?? <span className="size-6 shrink-0" aria-hidden />}
      <button
        type="button"
        onClick={onSelect}
        onKeyDown={onKeyDown}
        aria-pressed={selected}
        disabled={unavailable !== undefined}
        title={unavailable ?? [tag ? label + ' · ' + tag : label, ...(limits ?? [])].join('\n')}
        data-part={part}
        className="focus-visible:ring-ring/50 flex h-full min-w-0 flex-1 items-center gap-2 rounded-sm text-left text-sm outline-none focus-visible:ring-2 disabled:opacity-50"
      >
        {icon}
        <span
          className={cn('truncate', dimmed && 'text-muted-foreground line-through decoration-1')}
        >
          {label}
        </span>
        {limits && (
          <PencilOff
            className="text-muted-foreground size-3 shrink-0"
            aria-label="Partly editable"
          />
        )}
        {tag && (
          <span className="text-muted-foreground group-hover:text-foreground group-data-selected:text-foreground ml-auto max-w-[45%] shrink-0 truncate pr-1 text-[11px]">
            {tag}
          </span>
        )}
      </button>
      {actions && <div className="flex shrink-0 items-center">{actions}</div>}
    </div>
  )
}
