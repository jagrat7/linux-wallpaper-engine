import { Button } from '@/components/ui/button'
import { Download } from 'lucide-react'
import { LoadingButton } from '@/components/loading-button'
import { ApplyButton } from '../wallpaper/apply-button'
import type { WallpaperState } from '../wallpaper/wallpaper-actions.utils'
import { UnsubscribeButton } from './unsubscribe-button'

interface WorkshopActionButtonsProps extends WallpaperState {
  onDownload: () => void
  onUnsubscribe: () => void
  onApply: (screen?: string) => Promise<void>
  onStop: (screen?: string | string[]) => Promise<void>
  isUnsubscribing?: boolean
  /** The remove button's label, which depends on the remote. */
  removeLabel?: string
}

export function WorkshopActionButtons({
  path,
  downloadPercent,
  onDownload,
  onUnsubscribe,
  onApply,
  onStop,
  isApplying,
  isUnsubscribing = false,
  removeLabel,
  activeScreens,
}: WorkshopActionButtonsProps) {
  if (downloadPercent !== null) {
    return (
      <LoadingButton
        isLoading
        variant="default"
        className="w-full"
        loadingText={`Downloading ${downloadPercent}%`}
      >
        Download
      </LoadingButton>
    )
  }

  if (path === null) {
    return (
      <Button className="w-full gap-2" onClick={onDownload}>
        <Download className="size-4" />
        Download
      </Button>
    )
  }

  return (
    <div className="flex items-center gap-2">
      <ApplyButton
        itemId={path}
        onApply={onApply}
        onStop={onStop}
        isApplying={isApplying}
        activeScreens={activeScreens}
        className="flex-1"
      />
      <UnsubscribeButton onClick={onUnsubscribe} disabled={isUnsubscribing} label={removeLabel} />
    </div>
  )
}
