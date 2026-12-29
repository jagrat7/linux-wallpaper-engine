import type { ReactNode } from 'react'

/** The side panel of a step of the puppet editor. */
export function StepPanel({ hint, children }: { hint?: string; children: ReactNode }) {
  return (
    <aside className="scrollbar-styled flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l px-3 py-3">
      {hint && <p className="text-muted-foreground px-1 text-xs text-pretty">{hint}</p>}
      {children}
    </aside>
  )
}
