import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useAtomValue, useSetAtom } from 'jotai'
import { invalidate, rpcMutation, rpcQuery } from '@/lib/rpc'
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
  const applyMutation = useMutation(rpcMutation('wallpaper.setWallpaper'))
  const stopMutation = useMutation(rpcMutation('wallpaper.stopWalpaper'))
  const isUnsubscribed = unsubscribedWorkshopIds.has(itemId)

  const remoteMutation = useMutation(rpcMutation('remote.mutate'))

  const { data: remoteStatus } = useQuery(rpcQuery('remote.status', { remote }))
  const { data: libraryData } = useQuery(rpcQuery('wallpaper.getWallpapers'))
  const { data: activeWallpapers = [] } = useQuery({
    ...rpcQuery('wallpaper.getActiveWallpaper'),
    refetchInterval: 5000,
  })

  const installedWallpaper = libraryData?.wallpapers.find(
    (entry) => entry.provider === remote && entry.id === itemId,
  )

  // Steam deletes unsubscribed files only after app exit, so keep hiding them locally
  const wallpaperPath = isUnsubscribed ? null : (installedWallpaper?.path ?? null)
  const downloadProgress = remoteStatus?.downloads.find((entry) => entry.id === itemId) ?? null
  const isDownloading =
    !isUnsubscribed &&
    !wallpaperPath &&
    ((remoteMutation.isPending && remoteMutation.variables?.action.kind === 'download') ||
      downloadProgress != null)
  const isRemoving = remoteMutation.isPending && remoteMutation.variables?.action.kind === 'remove'

  const activeScreens = activeWallpapers
    .filter((entry) => entry.wallpaper.backgroundId === wallpaperPath)
    .map((entry) => entry.screen)

  const handleDownload = () => {
    setErrorMessage(null)
    remoteMutation.mutate(
      { remote, action: { kind: 'download', id: itemId } },
      {
        onSuccess: (result) => {
          if (!result.success) {
            setErrorMessage(result.error ?? 'Failed to download wallpaper.')
            return
          }
          removeUnsubscribedWorkshopId(itemId)
          void invalidate('remote.status')
        },
        onError: (error) => {
          setErrorMessage(error.message)
        },
      },
    )
  }

  const handleUnsubscribe = () => {
    setErrorMessage(null)
    remoteMutation.mutate(
      { remote, action: { kind: 'remove', id: itemId } },
      {
        onSuccess: (result) => {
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
          void invalidate('remote.status')
        },
        onError: (error) => {
          setErrorMessage(error.message)
        },
      },
    )
  }

  const handleApply = async (screen?: string) => {
    if (!wallpaperPath) return
    setIsApplying(true)
    setErrorMessage(null)
    try {
      const result = await applyMutation.mutateAsync({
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

      await invalidate('wallpaper.getActiveWallpaper')
      await invalidate('playlist.active')
    } catch {
      setIsApplying(false)
      setErrorMessage(WALLPAPER_APPLY_FAILED_MESSAGE)
    }
  }

  const handleStop = async (screen?: string | string[]) => {
    await stopMutation.mutateAsync({ screen })
    await invalidate('wallpaper.getActiveWallpaper')
    await invalidate('playlist.active')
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
