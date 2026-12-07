import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { MakerProject } from '@wallpaperx/contracts/maker'
import { isSteamProject } from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  WALLPAPER_APPLY_FAILED_MESSAGE,
} from '@wallpaperx/contracts/wallpaper'
import { ErrorMessage } from '@/components/error-message'
import { Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ApplyButton } from '@/components/wallpaper/apply-button'
import { BackendNotInstalledDialog } from '@/components/wallpaper/backend-not-installed-dialog'
import { invalidate, rpcMutation, rpcQuery } from '@/lib/rpc'

/** Shows the saved project on the desktop through the wallpaper service, like any library scene. */
export function ApplyProjectButton({
  project,
  flush,
}: {
  project: MakerProject
  /** Saves waiting edits; resolves to whether the project on disk is current. */
  flush: () => Promise<boolean>
}) {
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missingBackend, setMissingBackend] = useState(false)
  const apply = useMutation(rpcMutation('wallpaper.setWallpaper'))
  const stop = useMutation(rpcMutation('wallpaper.stopWalpaper'))
  const { data: active = [] } = useQuery({
    ...rpcQuery('wallpaper.getActiveWallpaper'),
    refetchInterval: 5000,
  })
  const activeScreens = active
    .filter((entry) => entry.wallpaper.backgroundId === project.path)
    .map((entry) => entry.screen)

  // The library only finds projects in a Steam library's Wallpaper Engine folder
  if (!isSteamProject(project.path)) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button gets no pointer events, so the tooltip hangs on its wrapper */}
          <span tabIndex={0} className="rounded-md">
            <Button size="sm" disabled>
              <Monitor className="size-4" />
              Apply
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-60">
          Install Wallpaper Engine through Steam to put wallpapers you make on the desktop
        </TooltipContent>
      </Tooltip>
    )
  }

  const handleApply = async (screen?: string) => {
    setApplying(true)
    setError(null)
    try {
      if (!(await flush())) {
        setError('The latest edits aren’t saved yet, so they can’t be applied')
        return
      }
      const result = await apply.mutateAsync({ backgroundId: project.path, screen })
      if (!result.success) {
        if (result.missingBackend || result.error === BACKEND_NOT_INSTALLED_ERROR_MESSAGE) {
          setMissingBackend(true)
        } else {
          setError(result.error ?? WALLPAPER_APPLY_FAILED_MESSAGE)
        }
      }
      await invalidate('wallpaper.getActiveWallpaper')
    } catch {
      setError(WALLPAPER_APPLY_FAILED_MESSAGE)
    } finally {
      setApplying(false)
    }
  }

  const handleStop = async (screen?: string | string[]) => {
    await stop.mutateAsync({ screen })
    await invalidate('wallpaper.getActiveWallpaper')
  }

  return (
    <div className="relative">
      <ApplyButton
        itemId={project.path}
        onApply={handleApply}
        onStop={handleStop}
        isApplying={applying}
        activeScreens={activeScreens}
        size="sm"
      />
      {error && (
        <ErrorMessage
          message={error}
          setMessage={setError}
          className="bg-popover border-border absolute top-full right-0 z-20 mt-1 w-72 border shadow-md"
        />
      )}
      <BackendNotInstalledDialog
        open={missingBackend}
        onOpenChange={setMissingBackend}
        kind="wallpaper-engine"
      />
    </div>
  )
}
