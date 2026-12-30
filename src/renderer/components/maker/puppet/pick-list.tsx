import { cn } from '@/lib/utils'

export function PickList({
  label,
  rows,
  picked,
  onPick,
}: {
  label: string
  rows: readonly { id: number; name: string; depth?: number; color?: string; note?: string }[]
  picked: number | null
  onPick: (id: number) => void
}) {
  return (
    <div role="listbox" aria-label={label} className="flex flex-col">
      {rows.map(({ id, name, depth = 0, color, note }) => (
        <button
          key={id}
          type="button"
          role="option"
          aria-selected={id === picked}
          onClick={() => onPick(id)}
          style={{ paddingLeft: `${0.5 + Math.min(depth, 8) * 0.75}rem` }}
          className={cn(
            'group/pick hover:bg-accent focus-visible:ring-ring/50 flex h-7 min-w-0 items-center gap-2 rounded-md pr-2 text-left text-xs outline-none focus-visible:ring-2',
            id === picked && 'bg-accent font-medium',
          )}
        >
          {color && (
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: color }}
            />
          )}
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {note && (
            <span className="text-muted-foreground group-hover/pick:text-foreground group-aria-selected/pick:text-foreground shrink-0">
              {note}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
