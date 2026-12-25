import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface UnsubscribeButtonProps {
  onClick: () => void
  disabled?: boolean
  /** What removing means for the wallpaper's remote: Steam unsubscribes, others delete the download. */
  label?: string
}

export function UnsubscribeButton({
  onClick,
  disabled = false,
  label = 'Unsubscribe',
}: UnsubscribeButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="hover:bg-destructive/10 hover:text-destructive shrink-0"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
        >
          <Trash2 className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
