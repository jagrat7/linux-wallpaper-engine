import { useCallback, useState } from 'react'
import { type Wallpaper } from '../wallpaper-card'
import { WallpaperSettings } from './wallpaper-settings'
import { useAtomSet } from '@effect/atom-react'
import { rpcMutation } from '@/lib/rpc'
import { ApplyButton } from '../apply-button'
import { WallpaperDetailsShell } from './wallpaper-details-shell'
import { QuickEffectsButton } from './quick-effects-button'
import { CompatibilitySection } from './compatibility-section'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { ErrorMessage } from '@/components/error-message'
import { UnsubscribeButton } from '@/components/workshop/unsubscribe-button'
import { addUnsubscribedWorkshopIdAtom } from '@/contexts/atoms/workshop-atoms'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { KIND_CAPABILITIES } from '@wallpaperx/contracts/wallpaper'

export { WallpaperDetailsShell } from './wallpaper-details-shell'
export { WallpaperMetadata } from './wallpaper-metadata'
export { WallpaperTags } from './wallpaper-tags'

const removeAtom = rpcMutation('wallpaper.remove')

interface WallpaperDetailsProps {
  wallpaper: Wallpaper
  actions: WallpaperActions
  onClose: () => void
  onUnsubscribe?: () => void
}

export function WallpaperDetails({
  wallpaper,
  actions,
  onClose,
  onUnsubscribe,
}: WallpaperDetailsProps) {
  const [isUnsubscribing, setIsUnsubscribing] = useState(false)
  const workshopId = wallpaper.workshopId ?? wallpaper.id
  const canUnsubscribe = !!wallpaper.workshopId
  const addUnsubscribedWorkshopId = useAtomSet(addUnsubscribedWorkshopIdAtom)
  const remove = useAtomSet(removeAtom, { mode: 'promise' })

  const capabilities = KIND_CAPABILITIES[wallpaper.kind]
  const { activeScreens, isApplying, error } = actions.stateOf(wallpaper)
  const { clearError } = actions
  const dismissError = useCallback(() => clearError(wallpaper), [clearError, wallpaper])

  const handleUnsubscribe = async () => {
    if (!canUnsubscribe) return
    setIsUnsubscribing(true)
    dismissError()
    try {
      const result = await remove({
        id: wallpaperKey(wallpaper.provider, wallpaper.id),
      })

      if (!result.success) {
        actions.fail(
          wallpaper,
          result.error ?? 'Steam is not connected. Start Steam and log in, then try again.',
        )
        return
      }

      addUnsubscribedWorkshopId(workshopId)
      onUnsubscribe?.()
    } catch {
      actions.fail(wallpaper, 'Steam is not connected. Start Steam and log in, then try again.')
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
              itemId={wallpaper.path}
              onApply={(screen) => actions.apply(wallpaper, screen)}
              onStop={actions.stop}
              isApplying={isApplying}
              activeScreens={activeScreens}
              className="flex-1"
            />
            {canUnsubscribe && (
              <UnsubscribeButton onClick={handleUnsubscribe} disabled={isUnsubscribing} />
            )}
          </div>
          <QuickEffectsButton key={wallpaper.path} wallpaper={wallpaper} />
          <ErrorMessage
            message={error}
            setMessage={dismissError}
            className="bg-destructive/10 mt-2"
          />
        </>
      }
    >
      {capabilities.compatibility && (
        <CompatibilitySection wallpaperId={wallpaperKey(wallpaper.provider, wallpaper.id)} />
      )}
      {capabilities.overrides.length > 0 && <WallpaperSettings wallpaper={wallpaper} />}
    </WallpaperDetailsShell>
  )
}
