import { Layers } from 'lucide-react'
import { providerDescriptor, type ProviderSnapshot } from '@wallpaperx/contracts/provider'
import { providerProblem } from '@wallpaperx/contracts/utils/provider-state'
import { SettingRow } from '@/components/settings/controls/setting-row-overlay'
import { Badge } from '@/components/ui/badge'
import { ProviderConfigureDialog } from './provider-configure-dialog'
import { ProviderIcon } from './provider-icon'

/** One provider in Settings → Providers: its wallpaper count, what is broken, and Configure. */
export function ProviderRow({ snapshot }: { snapshot: ProviderSnapshot }) {
  const { label } = providerDescriptor(snapshot.id)
  const problem = providerProblem(snapshot)

  return (
    <SettingRow
      disabled={!snapshot.built}
      label={
        <span className="flex flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <ProviderIcon id={snapshot.id} className="text-muted-foreground size-4" />
            {label}
            {snapshot.built && (
              <span
                className="text-muted-foreground flex items-center gap-1 text-xs tabular-nums"
                title={`${snapshot.built.wallpaperCount} wallpapers`}
              >
                <Layers className="size-3.5" />
                {snapshot.built.wallpaperCount}
              </span>
            )}
          </span>
          {problem && <span className="text-destructive pl-6 text-xs">{problem}</span>}
        </span>
      }
    >
      {snapshot.built ? (
        <ProviderConfigureDialog snapshot={snapshot} />
      ) : (
        <Badge variant="secondary">Coming soon</Badge>
      )}
    </SettingRow>
  )
}
