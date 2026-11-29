import type { ReactNode } from 'react'
import { ArrowUpCircle } from 'lucide-react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invalidate, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ReminderBanner, reminderBannerLinkClass } from '@/components/reminder-banner'

const linkClass = `font-medium underline underline-offset-2 transition-colors ${reminderBannerLinkClass.info}`

/** Checks for an update once per launch; Settings reads the running version from the same result */
export const updateCheckQuery = {
  ...rpcQuery('app.checkUpdate'),
  staleTime: Infinity,
  refetchOnWindowFocus: false,
  retry: false,
}

export function UpdateReminderBanner() {
  const { data: settings } = useQuery(rpcQuery('settings.get'))
  const { data: update } = useQuery(updateCheckQuery)
  // Only the AppImage downloads its own update; main pushes progress via `app.updateStatus`
  const { data: download } = useQuery({
    ...rpcQuery('app.updateStatus'),
    enabled: Boolean(update?.canAutoUpdate),
  })
  const updateSettings = useMutation({
    ...rpcMutation('settings.update'),
    onSuccess: () => invalidate('settings.get'),
  })
  const openExternal = useMutation(rpcMutation('window.openExternal'))
  const downloadUpdate = useMutation(rpcMutation('app.downloadUpdate'))
  const installUpdate = useMutation(rpcMutation('app.installUpdate'))

  if (!settings || !update?.hasUpdate || !update.latestVersion) return null
  // Closing the banner hides it for this version, whatever the download is doing
  if (settings.dismissedUpdateVersion === update.latestVersion) return null
  const downloadState = download?.state ?? 'idle'

  const viewRelease = (
    <button
      onClick={() => update.releaseUrl && openExternal.mutate({ url: update.releaseUrl })}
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
        <button onClick={() => installUpdate.mutate()} className={linkClass}>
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
        <button onClick={() => downloadUpdate.mutate()} className={linkClass}>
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
      onDismiss={() => updateSettings.mutate({ dismissedUpdateVersion: update.latestVersion })}
    >
      {message}
    </ReminderBanner>
  )
}
