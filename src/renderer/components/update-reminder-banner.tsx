import type { ReactNode } from 'react'
import { ArrowUpCircle } from 'lucide-react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Duration } from 'effect'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ReminderBanner, reminderBannerLinkClass } from '@/components/reminder-banner'

const linkClass = `font-medium underline underline-offset-2 transition-colors ${reminderBannerLinkClass.info}`

/** Checks for an update once per launch; Settings reads the running version from the same result */
export const updateCheckAtom = rpcQuery('app.checkUpdate', undefined, {
  staleTime: Duration.infinity,
  retry: false,
})

const updateSettingsAtom = rpcMutation('settings.update', { invalidates: ['settings.get'] })
const openExternalAtom = rpcMutation('window.openExternal')
const downloadUpdateAtom = rpcMutation('app.downloadUpdate')
const installUpdateAtom = rpcMutation('app.installUpdate')

export function UpdateReminderBanner() {
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const update = useAtomValue(updateCheckAtom, dataOf)
  // Only the AppImage downloads its own update; main pushes progress via `app.updateStatus`
  const download = useAtomValue(
    rpcQuery('app.updateStatus', undefined, { enabled: Boolean(update?.canAutoUpdate) }),
    dataOf,
  )
  const updateSettings = useAtomSet(updateSettingsAtom)
  const openExternal = useAtomSet(openExternalAtom)
  const downloadUpdate = useAtomSet(downloadUpdateAtom)
  const installUpdate = useAtomSet(installUpdateAtom)

  if (!settings || !update?.hasUpdate || !update.latestVersion) return null
  // Closing the banner hides it for this version, whatever the download is doing
  if (settings.dismissedUpdateVersion === update.latestVersion) return null
  const downloadState = download?.state ?? 'idle'

  const viewRelease = (
    <button
      onClick={() => update.releaseUrl && openExternal({ url: update.releaseUrl })}
      className={linkClass}
    >
      View release
    </button>
  )

  let message: ReactNode
  if (!update.canAutoUpdate) {
    message = (
      <>
        <span className="font-medium">Update available:</span> v{update.latestVersion} is out.{' '}
        {viewRelease}
      </>
    )
  } else if (downloadState === 'downloading') {
    message = <span className="font-medium">Downloading v{update.latestVersion}…</span>
  } else if (downloadState === 'ready') {
    message = (
      <>
        <span className="font-medium">v{update.latestVersion} is ready.</span>{' '}
        <button onClick={() => installUpdate()} className={linkClass}>
          Restart to update
        </button>
      </>
    )
  } else {
    message = (
      <>
        <span className="font-medium">
          {downloadState === 'failed' ? 'Update failed.' : 'Update available:'}
        </span>{' '}
        {downloadState === 'failed' ? '' : `v${update.latestVersion} is out. `}
        <button onClick={() => downloadUpdate()} className={linkClass}>
          {downloadState === 'failed' ? 'Try again' : 'Update now'}
        </button>{' '}
        · {viewRelease}
      </>
    )
  }

  return (
    <ReminderBanner
      variant="info"
      icon={<ArrowUpCircle />}
      onDismiss={() => updateSettings({ dismissedUpdateVersion: update.latestVersion })}
    >
      {message}
    </ReminderBanner>
  )
}
