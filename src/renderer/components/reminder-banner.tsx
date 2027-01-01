import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { cn } from '@/lib/utils'

type AlertVariant = 'warning' | 'info'

interface ReminderBannerProps {
  variant: AlertVariant
  icon: React.ReactNode
  children: React.ReactNode
  onDismiss: () => void
  className?: string
}

export const reminderBannerLinkClass = 'font-medium underline underline-offset-2 hover:no-underline'

export function ReminderBanner({
  variant,
  icon,
  children,
  onDismiss,
  className,
}: ReminderBannerProps) {
  return (
    <Alert
      variant={variant}
      className={cn('flex items-center justify-between gap-3 py-2.5', className)}
    >
      <div className="flex items-center gap-3">
        <span className="shrink-0 [&>svg]:size-4">{icon}</span>
        <p className="text-sm">{children}</p>
      </div>
      <Button
        variant="ghost"
        size="sm"
        onClick={onDismiss}
        className="shrink-0 hover:bg-current/10"
      >
        <X className="size-4" />
      </Button>
    </Alert>
  )
}
