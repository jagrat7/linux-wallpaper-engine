import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** How fields look in the editor's side panel: filled, so they read as fields on any theme. */
export const PANEL_FIELD = 'bg-muted/50 dark:bg-muted/50 border-border/70 shadow-none'

/** A number short enough for a small field: at most three decimals. */
const shown = (value: number) => Number(value.toFixed(3))

/**
 * A number field that only reports finite numbers, so a half-typed value never reaches a save.
 * The value is taken on Enter or when the field loses focus, and Escape drops it; arrow keys
 * step it.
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
  /** How far the arrow keys move it; by default fine for small values and whole for large ones. */
  step?: number
  /** The lowest value it takes; a lower one typed is raised to it. */
  min?: number
  /** The highest value it takes; a higher one typed is lowered to it. */
  max?: number
  className?: string
}) {
  // What is typed, until it is taken or dropped
  const [draft, setDraft] = useState<string | null>(null)

  // A rejected value puts the field back to what it holds, and one out of range to its limit
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const typed = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(typed)) return
    const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, typed))
    if (next !== shown(value)) onChange(next)
  }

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
        step={step ?? (Math.abs(value) < 10 ? 0.01 : 1)}
        value={draft ?? shown(value)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        // The wheel scrolls the panel; a focused number field would otherwise step under it
        onWheel={(event) => event.currentTarget.blur()}
        onKeyDown={(event) => {
          // Enter takes the value and Escape drops it; either way the field keeps focus
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape' && draft !== null) {
            event.stopPropagation()
            setDraft(null)
          }
        }}
        aria-label={label}
        aria-labelledby={label ? undefined : labelledBy}
        className={cn(
          PANEL_FIELD,
          'h-7 [appearance:textfield] px-2 text-right text-xs tabular-nums [&::-webkit-inner-spin-button]:appearance-none',
          prefix && 'pl-5',
          suffix && (suffix.length > 1 ? 'pr-5.5' : 'pr-4'),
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
