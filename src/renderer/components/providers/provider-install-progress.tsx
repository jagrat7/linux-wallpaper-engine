import { Loader2 } from 'lucide-react'
import type { HostProgramInstall, InstallPhase } from '@wallpaperx/contracts/provider'
import { Progress } from '@/components/ui/progress'

const PHASE_LABELS: Record<InstallPhase, string> = {
  starting: 'Starting',
  resolving: 'Resolving',
  downloading: 'Downloading',
  building: 'Building',
  installing: 'Installing',
  verifying: 'Verifying',
}

/** The step a running host program install is on, with a bar when the package manager says how far it is. */
export function ProviderInstallProgress({ install }: { install: HostProgramInstall }) {
  const percent = install.progress === undefined ? undefined : Math.round(install.progress * 100)

  return (
    <span
      role="status"
      aria-label={`${PHASE_LABELS[install.phase]}${percent === undefined ? '' : ` ${percent}%`}`}
      className="text-muted-foreground flex items-center gap-2 text-xs tabular-nums"
    >
      {percent === undefined && <Loader2 className="size-3.5 animate-spin" />}
      {PHASE_LABELS[install.phase]}
      {percent !== undefined && <Progress value={percent} className="h-1.5 w-28" />}
    </span>
  )
}
