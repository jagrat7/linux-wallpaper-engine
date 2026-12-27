import * as React from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SettingRowProps {
  label: React.ReactNode
  children: React.ReactNode
  disabled?: boolean
  changed?: boolean
  onClear?: () => void
  /** What the clear button says it does. */
  clearLabel?: string
  className?: string
}

export function SettingRow({
  label,
  children,
  disabled,
  changed,
  onClear,
  clearLabel = 'Reset to global default',
  className,
}: SettingRowProps) {
  return (
    <div
      data-slot="setting-row"
      className={cn(
        'relative flex items-center justify-between rounded-md px-4 py-3 transition-colors',
        disabled && 'cursor-not-allowed opacity-50 grayscale-[0.5] select-none',
        changed && 'bg-primary/10 ring-primary/30 ring-1',
        className,
      )}
    >
      <span className="min-w-0 text-sm">{label}</span>
      <div className="flex shrink-0 items-center gap-2">
        {children}
        {changed && onClear && !disabled && (
          <button
            onClick={onClear}
            className="text-muted-foreground hover:text-foreground transition-colors"
            title={clearLabel}
            aria-label={clearLabel}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}
