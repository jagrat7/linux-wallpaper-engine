import { useNavigate } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, ExternalLink, Layers } from 'lucide-react'
import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import { isInstalledState, providerState } from '@wallpaperx/contracts/utils/provider-state'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { rpcMutation } from '@/lib/rpc'
import { browseRoute, cn } from '@/lib/utils'
import { ProviderIcon } from './provider-icon'

/** One provider in Settings → Providers: whether it is set up here, and what to do next. */
export function ProviderRow({ snapshot }: { snapshot: ProviderSnapshot }) {
  const navigate = useNavigate()
  const openExternal = useMutation(rpcMutation('window.openExternal'))
  const { label } = providerDescriptor(snapshot.id)
  const state = providerState(snapshot)
  const browse = browseRoute(snapshot.id)
  const missing = snapshot.backends.find((entry) => !entry.installed)?.backend

  return (
    <SettingRow
      disabled={state === 'coming'}
      label={
        <span className="flex items-center gap-2">
          <ProviderIcon id={snapshot.id} className="text-muted-foreground size-4" />
          {label}
          {state !== 'coming' && (
            <span
              role="img"
              aria-label={state === 'installed' ? 'Installed' : 'Needs attention'}
              className={cn(
                'size-1.5 rounded-full',
                state === 'installed' ? 'bg-success' : 'bg-warning',
              )}
            />
          )}
        </span>
      }
    >
      {state === 'coming' && <Badge variant="secondary">Coming soon</Badge>}

      {state === 'installed' && snapshot.built && (
        <span
          className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums"
          title={`${snapshot.built.wallpaperCount} wallpapers`}
        >
          <Layers className="size-3.5" />
          {snapshot.built.wallpaperCount}
        </span>
      )}

      {state === 'unavailable' && (
        <p className="text-warning max-w-56 text-right text-xs">{snapshot.built?.status.message}</p>
      )}

      {state === 'needs-backend' && missing && (
        <Button
          variant="outline"
          size="sm"
          title={`${missing.label} is not installed`}
          onClick={() => openExternal.mutate({ url: missing.docsUrl })}
        >
          Install backend
          <ExternalLink />
        </Button>
      )}

      {isInstalledState(state) && browse && (
        <Button variant="outline" size="sm" onClick={() => navigate(browse)}>
          Browse
          <ArrowRight />
        </Button>
      )}
    </SettingRow>
  )
}
