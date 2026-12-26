import { useCallback } from 'react'
import { useAtom, useAtomSet } from '@effect/atom-react'
import { rpcMutation } from '@/lib/rpc'
import { WallpaperDetailsShell } from '../wallpaper/details-card/wallpaper-details'
import { WorkshopActionButtons } from './action-buttons'
import { ErrorMessage } from '@/components/error-message'
import { addUnsubscribedWorkshopIdAtom } from '@/contexts/atoms/workshop-atoms'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

const removeAtom = rpcMutation('remote.mutate', { invalidates: ['remote.status'] })

interface WorkshopWallpaperDetailsProps {
  remote: RemoteId
  wallpaper: Wallpaper
  actions: WallpaperActions
  onClose: () => void
}

export function WorkshopWallpaperDetails({
  remote,
  wallpaper,
  actions,
  onClose,
}: WorkshopWallpaperDetailsProps) {
  const addUnsubscribedWorkshopId = useAtomSet(addUnsubscribedWorkshopIdAtom)
  const [removing, removeDownload] = useAtom(removeAtom, { mode: 'promise' })
  const { error, ...state } = actions.stateOf(wallpaper)
  const { clearError } = actions
  const dismissError = useCallback(() => clearError(wallpaper), [clearError, wallpaper])

  const handleUnsubscribe = () => {
    dismissError()
    removeDownload({ remote, action: { kind: 'remove', id: wallpaper.id } }).then(
      (result) => {
        if (!result.success) {
          actions.fail(
            wallpaper,
            result.error ??
              (remote === 'steam'
                ? 'Failed to unsubscribe from wallpaper.'
                : 'Failed to delete the download.'),
          )
          return
        }
        addUnsubscribedWorkshopId(wallpaper.id)
      },
      (failure: unknown) =>
        actions.fail(wallpaper, failure instanceof Error ? failure.message : String(failure)),
    )
  }

  return (
    <WallpaperDetailsShell
      wallpaper={wallpaper}
      onClose={onClose}
      actions={
        <>
          <WorkshopActionButtons
            {...state}
            onDownload={() => void actions.download(wallpaper)}
            onUnsubscribe={handleUnsubscribe}
            onApply={(screen) => actions.apply(wallpaper, screen)}
            onStop={actions.stop}
            isUnsubscribing={removing.waiting}
            removeLabel={remote === 'steam' ? 'Unsubscribe' : 'Delete download'}
          />
          <ErrorMessage
            message={error}
            setMessage={dismissError}
            className="bg-destructive/10 mt-2"
          />
        </>
      }
    />
  )
}
