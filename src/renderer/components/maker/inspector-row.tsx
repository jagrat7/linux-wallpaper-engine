import { useId, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'

interface InspectorRowProps {
  label: string
  /** The control, given the id of the label that names it. */
  children: (labelId: string) => ReactNode
  /** Puts a changed value back; the label shows a reset button while it is set. */
  onReset?: () => void
  /** A trailing toggle, such as showing the value in the wallpaper's settings. */
  trailing?: ReactNode
  /** The control on its own line under the label, for controls wider than the row. */
  stacked?: boolean
  animated?: boolean
}

/**
 * One labelled setting in the editor's side panel. The label names the control for screen
 * readers and carries the reset button, so the control keeps the rest of the row and controls
 * line up row to row.
 */
export function InspectorRow({
  label,
  children,
  onReset,
  trailing,
  stacked,
  animated,
}: InspectorRowProps) {
  const labelId = useId()
  if (animated)
    return (
      <div className="flex min-h-8 items-center justify-between gap-2 px-1 text-xs">
        <span>{label}</span>
        <span className="text-muted-foreground">◆ Edit in Timeline</span>
      </div>
    )

  return (
    <div
      data-inspector-row
      className={cn(
        'group/row grid min-h-8 items-center gap-x-2 rounded-md px-1 py-0.5',
        stacked
          ? 'grid-cols-[minmax(0,1fr)_auto] gap-y-1 py-1'
          : trailing
            ? 'grid-cols-[5rem_minmax(0,1fr)_auto]'
            : 'grid-cols-[5rem_minmax(0,1fr)]',
      )}
    >
      <div className="flex min-w-0 items-center gap-0.5">
        <span
          id={labelId}
          className={cn(
            'text-muted-foreground line-clamp-2 min-w-0 text-xs leading-tight break-words',
            onReset && 'text-foreground',
          )}
          title={label}
        >
          {label}
        </span>
        {onReset && (
          <button
            type="button"
            onClick={(event) => {
              // The button goes once the value is back, so focus moves on to the control
              const row = event.currentTarget.closest('[data-inspector-row]')
              flushSync(onReset)
              row
                ?.querySelector<HTMLElement>('[data-control] :is(input, button, [tabindex="0"])')
                ?.focus()
            }}
            aria-label={`Reset ${label}`}
            title="Reset"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex size-5 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2"
          >
            <RotateCcw className="size-3" aria-hidden />
          </button>
        )}
      </div>
      {stacked ? (
        <>
          {trailing ?? <span />}
          {/* Beside the trailing slot's column, so it ends where the controls above it end */}
          <div data-control className={cn('min-w-0', !trailing && 'col-span-2')}>
            {children(labelId)}
          </div>
        </>
      ) : (
        <>
          <div data-control className="flex min-w-0 items-center">
            {children(labelId)}
          </div>
          {trailing}
        </>
      )}
    </div>
  )
}
