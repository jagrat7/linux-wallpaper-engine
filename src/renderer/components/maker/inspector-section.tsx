import { useId, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

interface InspectorSectionProps {
  title: string
  /** A small count beside the title, such as how many effects there are. */
  count?: number
  /** A control at the end of the header, such as Add. */
  action?: ReactNode
  /** Folded sections show only their header until opened; omit to keep the section open. */
  defaultOpen?: boolean
  /** The side panel section this one fills already shows its title, so it has no header. */
  headless?: boolean
  children: ReactNode
}

/** A titled group of settings in the editor's side panel, which can fold away. */
export function InspectorSection({
  title,
  count,
  action,
  defaultOpen,
  headless,
  children,
}: InspectorSectionProps) {
  const foldable = defaultOpen !== undefined
  const [open, setOpen] = useState(defaultOpen ?? true)
  const contentId = useId()
  const heading = (
    <>
      {foldable && (
        <ChevronRight
          className={cn('size-3.5 transition-transform', open && 'rotate-90')}
          aria-hidden
        />
      )}
      {title}
      {count !== undefined && (
        <span className="bg-muted text-muted-foreground rounded-full px-1.5 text-[10px] font-medium tabular-nums">
          {count}
        </span>
      )}
    </>
  )

  if (headless) return <div>{children}</div>

  return (
    <section aria-label={title} className="space-y-1.5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          {foldable ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={contentId}
              onClick={() => setOpen(!open)}
              className="hover:text-foreground focus-visible:ring-ring/50 -ml-1 flex items-center gap-1.5 rounded px-1 uppercase outline-none focus-visible:ring-2"
            >
              {heading}
            </button>
          ) : (
            <span className="flex items-center gap-1.5">{heading}</span>
          )}
        </h3>
        {action}
      </div>
      <div id={contentId} hidden={!open}>
        {children}
      </div>
    </section>
  )
}
