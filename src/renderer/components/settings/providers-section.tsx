import { useAtomValue } from '@effect/atom-react'
import { Blocks } from 'lucide-react'
import { providerState } from '@wallpaperx/contracts/utils/provider-state'
import { ProviderRow } from '@/components/providers/provider-row'
import { SettingsSection } from '@/components/settings/settings-section'
import { dataOf, rpcQuery } from '@/lib/rpc'

const ORDER = { installed: 0, unavailable: 1, 'needs-backend': 2, coming: 3 } as const

/** Every provider, installed ones first, and whether each is set up here. */
export function ProvidersSection() {
  const data = useAtomValue(rpcQuery('wallpaper.getWallpapers'), dataOf)
  const providers = (data?.providers ?? []).toSorted(
    (a, b) => ORDER[providerState(a)] - ORDER[providerState(b)],
  )

  return (
    <SettingsSection
      id="providers"
      icon={Blocks}
      title="Providers"
      description="Where your wallpapers come from"
    >
      {providers.map((snapshot) => (
        <ProviderRow key={snapshot.id} snapshot={snapshot} />
      ))}
    </SettingsSection>
  )
}
