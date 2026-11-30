import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  title: string
  /** A control under the title, such as the Browse page's provider picker. Never a sentence. */
  titleAddon?: ReactNode
  action?: ReactNode
  children?: ReactNode
  id?: string
  className?: string
}

export function PageHeader({
  title,
  titleAddon,
  action,
  children,
  id,
  className,
}: PageHeaderProps) {
  return (
    <div className={cn('mb-6 space-y-4', className)} id={id}>
      <div>
        <div className="flex min-h-9 items-center justify-between">
          <h1 className="text-2xl font-bold">{title}</h1>
          {action && <div className="shrink-0">{action}</div>}
        </div>
        {titleAddon && <div className="mt-0.5">{titleAddon}</div>}
      </div>

      {children}
    </div>
  )
}
