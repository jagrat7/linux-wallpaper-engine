import { Link } from '@tanstack/react-router'
import { ScanSearch } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invalidate, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ReminderBanner, reminderBannerLinkClass } from '@/components/reminder-banner'

export function ScanReminderBanner() {
  const { data: settings } = useQuery(rpcQuery('settings.get'))
  const updateSettings = useMutation({
    ...rpcMutation('settings.update'),
    onSuccess: () => invalidate('settings.get'),
  })

  if (!settings || settings.dismissedScanReminder) return null

  return (
    <ReminderBanner
      variant="warning"
      icon={<ScanSearch />}
      onDismiss={() => updateSettings.mutate({ dismissedScanReminder: true })}
    >
      <span className="font-medium">Recommended:</span> Scan your wallpapers for Linux
      compatibility.{' '}
      <Link
        to="/settings"
        className={`font-medium underline underline-offset-2 transition-colors ${reminderBannerLinkClass.warning}`}
      >
        Go to Settings
      </Link>
    </ReminderBanner>
  )
}
