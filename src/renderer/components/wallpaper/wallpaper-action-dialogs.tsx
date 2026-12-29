import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { DebugLogDialog } from './debug-log-dialog'

interface WallpaperActionDialogsProps {
  actions: WallpaperActions
}

/** What an apply can open: the log, in debug mode. One per page, however it was applied. */
export function WallpaperActionDialogs({ actions }: WallpaperActionDialogsProps) {
  return (
    actions.debugScreen && (
      <DebugLogDialog open onClose={actions.closeDebugLog} screen={actions.debugScreen} />
    )
  )
}
