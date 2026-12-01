import { useState } from 'react'
import { type Wallpaper } from '../wallpaper-card'
import { WallpaperSettings } from './wallpaper-settings'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invalidate, queryClient, rpcMutation, rpcQuery } from '@/lib/rpc'
import { ApplyButton } from '../apply-button'
import { DebugLogDialog } from '../debug-log-dialog'
import { WallpaperDetailsShell } from './wallpaper-details-shell'
import { CompatibilitySection } from './compatibility-section'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import { ErrorMessage } from '@/components/error-message'
import { UnsubscribeButton } from '@/components/workshop/unsubscribe-button'
import { useSetAtom } from 'jotai'
import { addUnsubscribedWorkshopIdAtom } from '@/contexts/atoms/workshop-atoms'
import { BackendNotInstalledDialog } from '../backend-not-installed-dialog'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  KIND_CAPABILITIES,
  WALLPAPER_APPLY_FAILED_MESSAGE,
} from '@wallpaperx/contracts/wallpaper'

export { WallpaperDetailsShell } from './wallpaper-details-shell'
export { WallpaperMetadata } from './wallpaper-metadata'
export { WallpaperTags } from './wallpaper-tags'

interface WallpaperDetailsProps {
  wallpaper: Wallpaper
  onClose: () => void
  onUnsubscribe?: () => void
}

export function WallpaperDetails({ wallpaper, onClose, onUnsubscribe }: WallpaperDetailsProps) {
  const [isApplying, setIsApplying] = useState(false)
  const [isUnsubscribing, setIsUnsubscribing] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [debugScreen, setDebugScreen] = useState<string | null>(null)
  const [showBackendDialog, setShowBackendDialog] = useState(false)
  const workshopId = wallpaper.workshopId ?? wallpaper.id
  const canUnsubscribe = !!wallpaper.workshopId
  const addUnsubscribedWorkshopId = useSetAtom(addUnsubscribedWorkshopIdAtom)
  const applyMutation = useMutation(rpcMutation('wallpaper.setWallpaper'))
  const stopMutation = useMutation(rpcMutation('wallpaper.stopWalpaper'))
  const removeMutation = useMutation(rpcMutation('wallpaper.remove'))

  const backgroundId = wallpaper.path ?? wallpaper.id
  const capabilities = KIND_CAPABILITIES[wallpaper.kind]
  const { data: settings } = useQuery(rpcQuery('settings.get'))

  const { data: activeWallpapers = [] } = useQuery({
    ...rpcQuery('wallpaper.getActiveWallpaper'),
    refetchInterval: 5000,
  })

  const activeScreens = activeWallpapers
    .filter((w) => w.wallpaper.backgroundId === backgroundId)
    .map((w) => w.screen)

  const handleApply = async (screen?: string) => {
    if (!backgroundId) return

    setIsApplying(true)
    setErrorMessage(null)
    try {
      const result = await applyMutation.mutateAsync({
        backgroundId,
        screen,
      })
      // Clear applying state in the same tick as any error update so the
      // button and error message stay in sync.
      setIsApplying(false)
      if (!result.success) {
        if (result.missingBackend || result.error === BACKEND_NOT_INSTALLED_ERROR_MESSAGE) {
          setShowBackendDialog(true)
          return
        }
        // Only a Wallpaper Engine project may just be incompatible; say why anything else failed
        setErrorMessage(
          wallpaper.kind === 'wallpaper-engine'
            ? WALLPAPER_APPLY_FAILED_MESSAGE
            : (result.error ?? WALLPAPER_APPLY_FAILED_MESSAGE),
        )
      }

      await invalidate('wallpaper.getActiveWallpaper')
      await invalidate('playlist.active')

      if (settings?.debugMode && result.success) {
        const displays = queryClient.getQueryData(rpcQuery('display.list').queryKey)
        const primary = displays?.find((d) => d.primary) ?? displays?.[0]
        setDebugScreen(screen ?? primary?.name ?? 'default')
      }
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

  const handleUnsubscribe = async () => {
    if (!canUnsubscribe) return
    setIsUnsubscribing(true)
    setErrorMessage(null)
    try {
      const result = await removeMutation.mutateAsync({
        id: wallpaperKey(wallpaper.provider, wallpaper.id),
      })

      if (!result.success) {
        setErrorMessage(
          result.error ?? 'Steam is not connected. Start Steam and log in, then try again.',
        )
        return
      }

      addUnsubscribedWorkshopId(workshopId)
      onUnsubscribe?.()
    } catch {
      setErrorMessage('Steam is not connected. Start Steam and log in, then try again.')
    } finally {
      setIsUnsubscribing(false)
    }
  }

  return (
    <WallpaperDetailsShell
      wallpaper={wallpaper}
      onClose={onClose}
      actions={
        <>
          <div className="flex items-center gap-2">
            <ApplyButton
              itemId={backgroundId}
              onApply={handleApply}
              onStop={handleStop}
              isApplying={isApplying}
              activeScreens={activeScreens}
              className="flex-1"
            />
            {canUnsubscribe && (
              <UnsubscribeButton onClick={handleUnsubscribe} disabled={isUnsubscribing} />
            )}
          </div>
          <ErrorMessage
            message={errorMessage}
            setMessage={setErrorMessage}
            className="bg-destructive/10 mt-2"
          />
        </>
      }
    >
      {debugScreen && (
        <DebugLogDialog
          open={!!debugScreen}
          onClose={() => setDebugScreen(null)}
          screen={debugScreen}
        />
      )}
      <BackendNotInstalledDialog
        open={showBackendDialog}
        onOpenChange={setShowBackendDialog}
        kind={wallpaper.kind}
      />

      {capabilities.compatibility && (
        <CompatibilitySection wallpaperId={wallpaperKey(wallpaper.provider, wallpaper.id)} />
      )}
      {capabilities.overrides.length > 0 && <WallpaperSettings wallpaper={wallpaper} />}
    </WallpaperDetailsShell>
  )
}
