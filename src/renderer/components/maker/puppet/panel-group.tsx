import type { ReactNode } from 'react'

/** A titled part of the side panel. */
export function PanelGroup({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col">
      <div className="flex h-7 items-center justify-between pl-1">
        <h3 className="text-xs font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}
