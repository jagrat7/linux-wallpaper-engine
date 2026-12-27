import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface SettingsSectionProps {
  id?: string
  title: string
  children: ReactNode
  className?: string
}

/** A titled group of `SettingRow`s, which run to its edges, with a line above all but the first. */
export function SettingsSection({ id, title, children, className }: SettingsSectionProps) {
  return (
    <section
      id={id}
      className={cn(
        'border-t pt-4 first:border-t-0 first:pt-0',
        '**:data-[slot=setting-row]:min-h-10.5 **:data-[slot=setting-row]:px-0 **:data-[slot=setting-row]:py-0',
        className,
      )}
    >
      <h2 className="mb-1 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}
