import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { HostProgramNotInstalledDialog } from './host-program-not-installed-dialog'
import { DebugLogDialog } from './debug-log-dialog'

interface WallpaperActionDialogsProps {
  actions: WallpaperActions
}

/** What an apply can open: the missing host program, and the log in debug mode. One per page, however it was applied. */
export function WallpaperActionDialogs({ actions }: WallpaperActionDialogsProps) {
  return (
    <>
      <HostProgramNotInstalledDialog
        open={actions.hostProgramDialog.open}
        onOpenChange={actions.closeHostProgramDialog}
        kind={actions.hostProgramDialog.kind}
      />
      {actions.debugScreen && (
        <DebugLogDialog open onClose={actions.closeDebugLog} screen={actions.debugScreen} />
      )}
    </>
  )
}
