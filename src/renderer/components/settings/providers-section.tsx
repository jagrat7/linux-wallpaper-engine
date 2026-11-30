import { useQuery } from '@tanstack/react-query'
import { Blocks } from 'lucide-react'
import { isInstalledState, providerState } from '@wallpaperx/contracts/utils/provider-state'
import { ProviderRow } from '@/components/providers/provider-row'
import { SettingsSection } from '@/components/settings/settings-section'
import { rpcQuery } from '@/lib/rpc'

const ORDER = { installed: 0, unavailable: 1, 'needs-backend': 2, coming: 3 } as const

/** Every provider, installed ones first, with what each needs and whether it is set up here. */
export function ProvidersSection() {
  const { data } = useQuery(rpcQuery('wallpaper.getWallpapers'))
  const providers = (data?.providers ?? []).toSorted(
    (a, b) => ORDER[providerState(a)] - ORDER[providerState(b)],
  )
  const installed = providers.filter((snapshot) => isInstalledState(providerState(snapshot)))

  return (
    <SettingsSection
      id="providers"
      icon={Blocks}
      title="Providers"
      description={`Where your wallpapers come from · ${installed.length} of ${providers.length} installed`}
    >
      {providers.map((snapshot) => (
        <ProviderRow key={snapshot.id} snapshot={snapshot} />
      ))}
    </SettingsSection>
  )
}
