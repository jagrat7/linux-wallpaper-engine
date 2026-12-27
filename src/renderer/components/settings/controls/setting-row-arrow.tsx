import type { ComponentProps } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

/** The button of a row that opens something: an arrow at its end, pressed by a click anywhere on the row. */
export function SettingRowArrow({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        'text-muted-foreground hover:text-foreground focus-visible:after:ring-ring transition-colors outline-none after:absolute after:-inset-x-2 after:inset-y-0 after:rounded-md focus-visible:after:ring-1',
        className,
      )}
      {...props}
    >
      <ChevronRight className="size-4" />
    </button>
  )
}
