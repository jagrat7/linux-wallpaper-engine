import { useState } from 'react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import type { MakerProject } from '@wallpaperx/contracts/maker'
import { isSteamProject } from '@wallpaperx/wallpaper-key'
import {
  HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE,
  WALLPAPER_APPLY_FAILED_MESSAGE,
} from '@wallpaperx/contracts/wallpaper'
import { ErrorMessage } from '@/components/error-message'
import { Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ApplyButton } from '@/components/wallpaper/apply-button'
import { HostProgramNotInstalledDialog } from '@/components/wallpaper/host-program-not-installed-dialog'
import { call, dataOf, refetch, rpcAction, rpcQuery } from '@/lib/rpc'
import type { AppRpc, RpcInput } from '../../../shared/rpc'

// One button per editor, and it waits while it applies, so its calls never overlap
const applyAtom = rpcAction((input: RpcInput<AppRpc, 'wallpaper.setWallpaper'>, get) =>
  Effect.tap(call('wallpaper.setWallpaper', input), () =>
    refetch(get.registry, ['wallpaper.getActiveWallpaper']),
  ),
)
const stopAtom = rpcAction((screen: RpcInput<AppRpc, 'wallpaper.stopWalpaper'>['screen'], get) =>
  Effect.andThen(
    call('wallpaper.stopWalpaper', { screen }),
    refetch(get.registry, ['wallpaper.getActiveWallpaper']),
  ),
)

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
  const [missingHostProgram, setMissingHostProgram] = useState(false)
  const setWallpaper = useAtomSet(applyAtom, { mode: 'promise' })
  const stop = useAtomSet(stopAtom, { mode: 'promise' })
  const active = useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? []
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
      const result = await setWallpaper({ backgroundId: project.path, screen })
      if (!result.success) {
        if (
          result.missingHostProgram ||
          result.error === HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE
        ) {
          setMissingHostProgram(true)
        } else {
          setError(result.error ?? WALLPAPER_APPLY_FAILED_MESSAGE)
        }
      }
    } catch {
      setError(WALLPAPER_APPLY_FAILED_MESSAGE)
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="relative">
      <ApplyButton
        itemId={project.path}
        onApply={handleApply}
        onStop={stop}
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
      <HostProgramNotInstalledDialog
        open={missingHostProgram}
        onOpenChange={setMissingHostProgram}
        kind="wallpaper-engine"
      />
    </div>
  )
}
