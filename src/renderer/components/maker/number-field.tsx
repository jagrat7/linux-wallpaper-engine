import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** How fields look in the editor's side panel: filled, so they read as fields on any theme. */
export const PANEL_FIELD = 'bg-muted/50 dark:bg-muted/50 border-border/70 shadow-none'

/** A number short enough for a small field: at most three decimals. */
const shown = (value: number) => Number(value.toFixed(3))

/**
 * A number field that only reports finite numbers, so a half-typed value never reaches a save.
 * The value is taken on Enter or when the field loses focus; arrow keys step it.
 */
export function NumberField({
  value,
  onChange,
  label,
  labelledBy,
  prefix,
  suffix,
  step,
  min,
  max,
  className,
}: {
  value: number
  onChange: (value: number) => void
  /** The field's name, when no visible label names it. */
  label?: string
  labelledBy?: string
  /** A short tag inside the field before the number, such as an axis. */
  prefix?: string
  /** A unit inside the field after the number. */
  suffix?: string
  step?: number
  /** The lowest value it takes; a lower one typed is raised to it. */
  min?: number
  /** The highest value it takes; a higher one typed is lowered to it. */
  max?: number
  className?: string
}) {
  return (
    <div className={cn('relative min-w-0', className ?? 'w-16')}>
      {prefix && (
        <span
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[10px] font-medium uppercase"
          aria-hidden
        >
          {prefix}
        </span>
      )}
      <Input
        type="number"
        step={step ?? 'any'}
        defaultValue={shown(value)}
        key={shown(value)}
        onBlur={(event) => {
          const typed = Number(event.target.value)
          const valid = event.target.value.trim() !== '' && Number.isFinite(typed)
          const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, typed))
          if (valid && next !== shown(value)) onChange(next)
          // A rejected value puts the field back to what it holds, and one out of range to its limit
          else event.target.value = String(shown(value))
          if (valid && next !== typed) event.target.value = String(shown(next))
        }}
        onKeyDown={(event) => {
          // Escape drops what was typed, then leaves like Enter
          if (event.key === 'Escape') event.currentTarget.value = String(shown(value))
          if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
        }}
        aria-label={label}
        aria-labelledby={label ? undefined : labelledBy}
        className={cn(
          PANEL_FIELD,
          'h-7 [appearance:textfield] px-2 text-right text-xs tabular-nums [&::-webkit-inner-spin-button]:appearance-none',
          prefix && 'pl-5',
          suffix && 'pr-4',
        )}
      />
      {suffix && (
        <span
          className="text-muted-foreground pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 text-xs"
          aria-hidden
        >
          {suffix}
        </span>
      )}
    </div>
  )
}
