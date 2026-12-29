import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

/** A row that opens to show what it holds, with its actions at the end. */
export function ParticleFold({
  label,
  note,
  open,
  onOpen,
  actions,
  children,
}: {
  label: string
  note?: string
  open: boolean
  onOpen: (open: boolean) => void
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpen} className="bg-muted/30 rounded-md">
      <div className="flex items-center gap-0.5 pr-1">
        <CollapsibleTrigger className="focus-visible:ring-ring/50 flex min-h-8 min-w-0 flex-1 items-center gap-1 rounded-md px-1 text-left text-xs outline-none focus-visible:ring-2">
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')}
          />
          <span className="truncate">{label}</span>
        </CollapsibleTrigger>
        {open && actions}
      </div>
      {note && <p className="text-muted-foreground px-2 pb-1 text-xs">{note}</p>}
      <CollapsibleContent className="px-1 pb-1">{children}</CollapsibleContent>
    </Collapsible>
  )
}
