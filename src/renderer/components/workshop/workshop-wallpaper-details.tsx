import { useState } from 'react'
import { useAtom, useAtomSet, useAtomValue as useEffectAtomValue } from '@effect/atom-react'
import { useAtomValue, useSetAtom } from 'jotai'
import { dataOf, invalidateAtom, rpcMutation, rpcQuery } from '@/lib/rpc'
import { WallpaperDetailsShell } from '../wallpaper/details-card/wallpaper-details'
import { WorkshopActionButtons } from './action-buttons'
import { BackendNotInstalledDialog } from '@/components/wallpaper/backend-not-installed-dialog'
import { ErrorMessage } from '@/components/error-message'
import {
  addUnsubscribedWorkshopIdAtom,
  removeUnsubscribedWorkshopIdAtom,
  unsubscribedWorkshopIdsAtom,
} from '@/contexts/atoms/workshop-atoms'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  WALLPAPER_APPLY_FAILED_MESSAGE,
  type Wallpaper,
} from '@wallpaperx/contracts/wallpaper'

const applyAtom = rpcMutation('wallpaper.setWallpaper')
const stopAtom = rpcMutation('wallpaper.stopWalpaper')
const downloadAtom = rpcMutation('remote.mutate', { invalidates: ['remote.status'] })
const removeAtom = rpcMutation('remote.mutate', { invalidates: ['remote.status'] })

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

interface WorkshopWallpaperDetailsProps {
  remote: RemoteId
  wallpaper: Wallpaper
  onClose: () => void
}

export function WorkshopWallpaperDetails({
  remote,
  wallpaper,
  onClose,
}: WorkshopWallpaperDetailsProps) {
  const [isApplying, setIsApplying] = useState(false)
  const [showBackendDialog, setShowBackendDialog] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const itemId = wallpaper.workshopId ?? wallpaper.id
  const unsubscribedWorkshopIds = useAtomValue(unsubscribedWorkshopIdsAtom)
  const addUnsubscribedWorkshopId = useSetAtom(addUnsubscribedWorkshopIdAtom)
  const removeUnsubscribedWorkshopId = useSetAtom(removeUnsubscribedWorkshopIdAtom)
  const apply = useAtomSet(applyAtom, { mode: 'promise' })
  const stop = useAtomSet(stopAtom, { mode: 'promise' })
  const invalidate = useAtomSet(invalidateAtom, { mode: 'promise' })
  const isUnsubscribed = unsubscribedWorkshopIds.has(itemId)

  const [downloading, download] = useAtom(downloadAtom, { mode: 'promise' })
  const [removing, removeDownload] = useAtom(removeAtom, { mode: 'promise' })

  const remoteStatus = useEffectAtomValue(rpcQuery('remote.status', { remote }), dataOf)
  const libraryData = useEffectAtomValue(rpcQuery('wallpaper.getWallpapers'), dataOf)
  const activeWallpapers =
    useEffectAtomValue(
      rpcQuery('wallpaper.getActiveWallpaper', undefined, { refetchInterval: 5000 }),
      dataOf,
    ) ?? []

  const installedWallpaper = libraryData?.wallpapers.find(
    (entry) => entry.provider === remote && entry.id === itemId,
  )

  // Steam deletes unsubscribed files only after app exit, so keep hiding them locally
  const wallpaperPath = isUnsubscribed ? null : (installedWallpaper?.path ?? null)
  const downloadProgress = remoteStatus?.downloads.find((entry) => entry.id === itemId) ?? null
  const isDownloading =
    !isUnsubscribed &&
    !wallpaperPath &&
    (downloading.waiting || downloadProgress != null)
  const isRemoving = removing.waiting

  const activeScreens = activeWallpapers
    .filter((entry) => entry.wallpaper.backgroundId === wallpaperPath)
    .map((entry) => entry.screen)

  const handleDownload = () => {
    setErrorMessage(null)
    download({ remote, action: { kind: 'download', id: itemId } }).then(
      (result) => {
        if (!result.success) {
          setErrorMessage(result.error ?? 'Failed to download wallpaper.')
          return
        }
        removeUnsubscribedWorkshopId(itemId)
      },
      (error: unknown) => setErrorMessage(messageOf(error)),
    )
  }

  const handleUnsubscribe = () => {
    setErrorMessage(null)
    removeDownload({ remote, action: { kind: 'remove', id: itemId } }).then(
      (result) => {
        if (!result.success) {
          setErrorMessage(
            result.error ??
              (remote === 'steam'
                ? 'Failed to unsubscribe from wallpaper.'
                : 'Failed to delete the download.'),
          )
          return
        }
        addUnsubscribedWorkshopId(itemId)
      },
      (error: unknown) => setErrorMessage(messageOf(error)),
    )
  }

  const handleApply = async (screen?: string) => {
    if (!wallpaperPath) return
    setIsApplying(true)
    setErrorMessage(null)
    try {
      const result = await apply({
        backgroundId: wallpaperPath,
        screen,
      })
      setIsApplying(false)
      if (!result.success) {
        if (result.missingBackend || result.error === BACKEND_NOT_INSTALLED_ERROR_MESSAGE) {
          setShowBackendDialog(true)
          return
        }
        setErrorMessage(WALLPAPER_APPLY_FAILED_MESSAGE)
      }

      await invalidate(['wallpaper.getActiveWallpaper', 'playlist.active'])
    } catch {
      setIsApplying(false)
      setErrorMessage(WALLPAPER_APPLY_FAILED_MESSAGE)
    }
  }

  const handleStop = async (screen?: string | string[]) => {
    await stop({ screen })
    await invalidate(['wallpaper.getActiveWallpaper', 'playlist.active'])
  }

  return (
    <WallpaperDetailsShell
      wallpaper={wallpaper}
      onClose={onClose}
      actions={
        <>
          <WorkshopActionButtons
            wallpaperPath={wallpaperPath}
            downloadProgress={downloadProgress}
            isDownloading={isDownloading}
            onDownload={handleDownload}
            onUnsubscribe={handleUnsubscribe}
            onApply={handleApply}
            onStop={handleStop}
            isApplying={isApplying}
            isUnsubscribing={isRemoving}
            removeLabel={remote === 'steam' ? 'Unsubscribe' : 'Delete download'}
            activeScreens={activeScreens}
          />
          <ErrorMessage
            message={errorMessage}
            setMessage={setErrorMessage}
            className="bg-destructive/10 mt-2"
          />
        </>
      }
    >
      <BackendNotInstalledDialog
        open={showBackendDialog}
        onOpenChange={setShowBackendDialog}
        kind={wallpaper.kind}
      />
    </WallpaperDetailsShell>
  )
}
