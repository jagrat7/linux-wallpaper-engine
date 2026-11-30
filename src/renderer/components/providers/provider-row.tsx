import { AlertTriangle, Check, CircleDashed, Clock, Layers, type LucideIcon } from 'lucide-react'
import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import {
  isInstalledState,
  providerState,
  type ProviderState,
} from '@wallpaperx/contracts/utils/provider-state'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { ProviderActions } from './provider-actions'
import { ProviderBackendStatus } from './provider-backend-status'
import { ProviderIcon } from './provider-icon'

const STATE_BADGES: Record<
  ProviderState,
  { label: string; icon: LucideIcon; variant: 'success' | 'warning' | 'outline' | 'secondary' }
> = {
  installed: { label: 'Installed', icon: Check, variant: 'success' },
  unavailable: { label: 'Unavailable', icon: AlertTriangle, variant: 'warning' },
  'needs-backend': { label: 'Not installed', icon: CircleDashed, variant: 'outline' },
  coming: { label: 'Coming soon', icon: Clock, variant: 'secondary' },
}

/** One provider in Settings → Providers: what it is, whether it is set up here, and what to do next. */
export function ProviderRow({ snapshot }: { snapshot: ProviderSnapshot }) {
  const descriptor = providerDescriptor(snapshot.id)
  const state = providerState(snapshot)
  const badge = STATE_BADGES[state]
  const installed = isInstalledState(state)

  return (
    <article
      aria-label={descriptor.label}
      className={cn(
        'flex flex-col gap-4 p-4 sm:flex-row sm:items-start',
        !installed && 'bg-muted/20',
        state === 'coming' && 'opacity-60',
      )}
    >
      <div
        className={cn(
          'flex size-11 shrink-0 items-center justify-center rounded-lg',
          installed ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground',
        )}
      >
        <ProviderIcon id={snapshot.id} className="size-5" />
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{descriptor.label}</h3>
            <Badge variant={badge.variant}>
              <badge.icon />
              {badge.label}
            </Badge>
          </div>
          <p className="text-muted-foreground text-sm">{descriptor.description}</p>
        </div>

        {state === 'unavailable' && snapshot.built?.status.message && (
          <p className="text-warning flex items-center gap-2 text-sm">
            <AlertTriangle className="size-4 shrink-0" />
            {snapshot.built.status.message}
          </p>
        )}

        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {snapshot.backends.map((entry) => (
            <ProviderBackendStatus key={entry.kind} entry={entry} />
          ))}
          {snapshot.built && (
            <span className="flex items-center gap-1.5">
              <Layers className="size-4" />
              {snapshot.built.wallpaperCount}{' '}
              {snapshot.built.wallpaperCount === 1 ? 'wallpaper' : 'wallpapers'}
            </span>
          )}
        </div>
      </div>

      <ProviderActions snapshot={snapshot} state={state} />
    </article>
  )
}
