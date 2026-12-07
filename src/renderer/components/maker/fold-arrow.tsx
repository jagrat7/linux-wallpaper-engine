import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/** The fold arrow at the start of a section's header, pointing down while it is open. */
export function FoldArrow({ folded }: { folded: boolean }) {
  return (
    <ChevronRight
      className={cn(
        'text-muted-foreground size-3.5 shrink-0 transition-transform',
        !folded && 'rotate-90',
      )}
      aria-hidden
    />
  )
}
