import type { ReactNode } from 'react'

interface InspectorSectionProps {
  title: string
  /** A control at the end of the header, such as a switch that turns the section on. */
  action?: ReactNode
  children: ReactNode
}

/** A titled group of settings in the editor's side panel. */
export function InspectorSection({ title, action, children }: InspectorSectionProps) {
  return (
    <section aria-label={title} className="space-y-1.5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
}
