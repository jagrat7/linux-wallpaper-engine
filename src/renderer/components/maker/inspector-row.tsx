import { useId, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

interface InspectorRowProps {
  label: string
  /** The control, given the id of the label that names it. */
  children: (labelId: string) => ReactNode
  /** Puts a changed value back; the reset button shows while it is set. */
  onReset?: () => void
  /** A trailing toggle, such as showing the value in the wallpaper's settings. */
  trailing?: ReactNode
  /** The control on its own line under the label, for controls wider than the row. */
  stacked?: boolean
}

/**
 * One labelled setting in the editor's side panel. The label names the control for screen
 * readers, and the reset and trailing slots keep their place so controls line up row to row.
 */
export function InspectorRow({ label, children, onReset, trailing, stacked }: InspectorRowProps) {
  const labelId = useId()
  const actions = (
    <div className="flex items-center justify-end">
      {onReset ? (
        <IconButton
          icon={RotateCcw}
          size="sm"
          className="size-6 [&>svg]:size-3.5"
          aria-label={`Reset ${label}`}
          title="Reset"
          onClick={onReset}
        />
      ) : (
        <span className="size-6" aria-hidden />
      )}
      {trailing}
    </div>
  )

  return (
    <div
      className={cn(
        'group/row grid items-center gap-x-2 rounded-md px-1 py-1',
        stacked
          ? 'grid-cols-[minmax(0,1fr)_auto] gap-y-1'
          : 'grid-cols-[5.5rem_minmax(0,1fr)_auto]',
      )}
    >
      <span
        id={labelId}
        className={cn(
          'text-muted-foreground line-clamp-2 text-xs leading-tight break-words',
          onReset && 'text-foreground',
        )}
        title={label}
      >
        {label}
      </span>
      {stacked ? (
        <>
          {actions}
          <div className="col-span-2 min-w-0">{children(labelId)}</div>
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center">{children(labelId)}</div>
          {actions}
        </>
      )}
    </div>
  )
}
