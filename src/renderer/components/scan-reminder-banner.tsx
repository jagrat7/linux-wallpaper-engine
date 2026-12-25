import { Link } from '@tanstack/react-router'
import { ScanSearch } from 'lucide-react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ReminderBanner, reminderBannerLinkClass } from '@/components/reminder-banner'

const updateSettingsAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })

export function ScanReminderBanner() {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const updateSettings = useAtomSet(updateSettingsAtom)

  if (!settings || settings.dismissedScanReminder) return null

  return (
    <ReminderBanner
      variant="warning"
      icon={<ScanSearch />}
      onDismiss={() => updateSettings({ dismissedScanReminder: true })}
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
