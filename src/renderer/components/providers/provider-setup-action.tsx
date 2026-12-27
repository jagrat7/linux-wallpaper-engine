import { useAtomSet } from '@effect/atom-react'
import { CircleArrowUp, Download, ExternalLink, RotateCw } from 'lucide-react'
import type { HostProgramAction } from '@wallpaperx/contracts/provider'
import type { ProviderSetup } from '@wallpaperx/provider-setup/provider-state'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { rpcMutation } from '@/lib/rpc'
import { ProviderInstallProgress } from './provider-install-progress'

const openExternalAtom = rpcMutation('window.openExternal')

/**
 * The provider's one button when its host program needs work: Install, Reinstall or Update,
 * progress while it installs, with Cancel while Cancel can stop it, or the install docs when the app cannot.
 */
export function ProviderSetupAction({
  setup,
  pending,
  onAction,
  showProgress = true,
}: {
  setup: Exclude<ProviderSetup, { kind: 'configure' }>
  pending: boolean
  onAction: (kind: HostProgramAction['kind']) => void
  /** Off where the row shows a running install's progress itself. */
  showProgress?: boolean
}) {
  const openExternal = useAtomSet(openExternalAtom)

  if (setup.kind === 'installing') {
    return (
      <span className="flex items-center gap-3">
        {showProgress && <ProviderInstallProgress install={setup.install} />}
        {setup.install.cancellable && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => onAction('cancel')}>
            Cancel
          </Button>
        )}
      </span>
    )
  }

  if (setup.kind === 'manual') {
    return (
      <Button
        variant="outline"
        size="sm"
        className="bg-transparent"
        onClick={() => openExternal({ url: setup.hostProgram.docsUrl })}
      >
        How to install
        <ExternalLink />
      </Button>
    )
  }

  const button = (
    <Button size="sm" disabled={pending} onClick={() => onAction(setup.kind)}>
      {setup.update ? <CircleArrowUp /> : setup.kind === 'reinstall' ? <RotateCw /> : <Download />}
      {setup.update ? 'Update' : setup.kind === 'reinstall' ? 'Reinstall' : 'Install'}
    </Button>
  )
  if (!setup.route.elevated) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>You&apos;ll be asked for your password</TooltipContent>
    </Tooltip>
  )
}
