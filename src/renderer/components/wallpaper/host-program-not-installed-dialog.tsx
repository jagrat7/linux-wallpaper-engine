import { useAtom, useAtomValue } from '@effect/atom-react'
import { AlertTriangle, Check } from 'lucide-react'
import {
  WALLPAPER_ENGINE_HOST_PROGRAM,
  type ProviderId,
  type RendererId,
} from '@wallpaperx/contracts/provider'
import {
  providerProblem,
  providerSetup,
  type ProviderSetup,
} from '@wallpaperx/provider-setup/provider-state'
import {
  rendererProblem,
  rendererSetup,
  type RendererSetup,
} from '@wallpaperx/provider-setup/renderer-setup'
import type { Catalog, WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import { ProviderSetupAction } from '@/components/providers/provider-setup-action'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { dataOf, rpcMutation, rpcQuery } from '@/lib/rpc'

interface HostProgramNotInstalledDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The kind that failed to start, which decides the host program: Wallpaper Engine's, or the image renderer in use. */
  kind: WallpaperKind
}

type Setup = ProviderSetup | RendererSetup

interface HostProgramTarget {
  label: string
  setup?: Setup
  problem?: string
  /** The provider whose `mutate` installs it, and the renderer to name when it is not the one in use. */
  provider: ProviderId
  renderer?: RendererId
}

// The host program `kind` draws with now, where it stands, and how to install it
const hostProgramFor = (
  catalog: Catalog | undefined,
  kind: WallpaperKind,
): HostProgramTarget | undefined => {
  if (kind === 'image') {
    const image = catalog?.renderers.find((renderers) => renderers.kind === 'image')
    const option = image?.options.find((candidate) => candidate.id === image.active)
    if (!option) return undefined
    return {
      label: option.hostProgram.label,
      setup: rendererSetup(option),
      problem: rendererProblem(option),
      provider: 'local',
      renderer: option.id,
    }
  }
  const steam = catalog?.providers.find((snapshot) => snapshot.id === 'steam')
  return {
    label: WALLPAPER_ENGINE_HOST_PROGRAM.label,
    setup: steam ? providerSetup(steam) : undefined,
    problem: steam ? providerProblem(steam) : undefined,
    provider: 'steam',
  }
}

const installAtom = rpcMutation('provider.mutate', { invalidates: ['wallpaper.getWallpapers'] })

/** Apply found the host program missing: say which, and install it from here when the app can. */
export function HostProgramNotInstalledDialog({
  open,
  onOpenChange,
  kind,
}: HostProgramNotInstalledDialogProps) {
  const catalog = useAtomValue(
    rpcQuery('wallpaper.getWallpapers', undefined, { enabled: open }),
    dataOf,
  )
  const [install, startInstall] = useAtom(installAtom)
  const target = hostProgramFor(catalog, kind)
  const setup = target?.setup
  const ready = setup?.kind === 'configure' || setup?.kind === 'ready'
  const label = target?.label ?? 'The host program'
  const title = ready
    ? `${label} is installed`
    : setup?.kind === 'reinstall'
      ? `${label} does not start`
      : setup?.kind === 'blocked'
        ? `${label} cannot run here`
        : `${label} is missing`
  const description = ready
    ? 'It is installed now. Apply the wallpaper again.'
    : setup?.kind === 'reinstall'
      ? target?.problem
      : setup?.kind === 'blocked'
        ? setup.reason
        : setup?.kind === 'manual' && setup.reason
          ? setup.reason
          : 'Install it, then apply the wallpaper again.'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border max-w-md">
        <DialogHeader className="gap-3 pr-6">
          <div className="border-destructive/20 bg-destructive/10 text-destructive flex size-10 items-center justify-center rounded-md border">
            <AlertTriangle className="size-5" />
          </div>
          <div className="grid gap-2">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="leading-6">{description}</DialogDescription>
          </div>
        </DialogHeader>

        <DialogFooter className="items-center">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {ready ? 'Close' : 'Dismiss'}
          </Button>
          {ready && <Check className="text-success size-4" aria-label="Installed" />}
          {target &&
            setup &&
            setup.kind !== 'configure' &&
            setup.kind !== 'ready' &&
            setup.kind !== 'blocked' && (
              <ProviderSetupAction
                setup={setup}
                pending={install.waiting}
                onAction={(action) =>
                  startInstall({
                    provider: target.provider,
                    action: { kind: action, ...(target.renderer && { renderer: target.renderer }) },
                  })
                }
              />
            )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
