import { SlidersHorizontal } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/**
 * Shows a setting in the finished wallpaper's own settings, so it can be changed after the
 * wallpaper is applied. Faint until the row is pointed at, and lit while it is on.
 */
export function ExposeToggle({
  label,
  exposed,
  onToggle,
}: {
  label: string
  exposed: boolean
  onToggle: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton
          icon={SlidersHorizontal}
          size="sm"
          pressed={exposed}
          aria-label={`Show ${label} in the wallpaper's settings`}
          className={cn(
            'size-6 [&>svg]:size-3.5',
            !exposed &&
              'opacity-40 group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100',
          )}
          onClick={onToggle}
        />
      </TooltipTrigger>
      <TooltipContent side="top" align="end" className="max-w-56">
        {exposed
          ? 'Shown in the wallpaper’s settings, where it can be changed after applying'
          : 'Show in the wallpaper’s settings, so it can be changed after applying'}
      </TooltipContent>
    </Tooltip>
  )
}
