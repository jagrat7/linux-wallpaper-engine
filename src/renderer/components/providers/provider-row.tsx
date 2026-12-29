import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Badge } from '@/components/ui/badge'
import { providerProblem, providerState } from '@/lib/provider-state'
import { ProviderConfigureDialog } from './provider-configure-dialog'
import { ProviderIcon } from './provider-icon'

/** One provider in Settings → Providers: its wallpaper count, why it cannot be used, and the arrow to Configure. */
export function ProviderRow({ snapshot }: { snapshot: ProviderSnapshot }) {
  const { label } = providerDescriptor(snapshot.id)
  const coming = providerState(snapshot) === 'coming'
  const problem = providerProblem(snapshot)

  return (
    <SettingRow
      disabled={coming}
      className="gap-4"
      label={
        <span className="flex items-center gap-2.5">
          <ProviderIcon id={snapshot.id} className="text-muted-foreground size-4 shrink-0" />
          <span className="min-w-0">
            {label}
            {problem && (
              <span
                className="text-muted-foreground line-clamp-2 text-xs break-words"
                title={problem}
              >
                {problem}
              </span>
            )}
          </span>
        </span>
      }
    >
      {!!snapshot.built?.wallpaperCount && (
        <span
          className="text-muted-foreground text-sm tabular-nums"
          title={`${snapshot.built.wallpaperCount} wallpapers`}
        >
          {snapshot.built.wallpaperCount}
        </span>
      )}
      {coming ? (
        <Badge variant="secondary">Coming soon</Badge>
      ) : (
        <ProviderConfigureDialog snapshot={snapshot} />
      )}
    </SettingRow>
  )
}
