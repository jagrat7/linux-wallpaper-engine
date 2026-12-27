import { useAtomValue } from '@effect/atom-react'
import { providerState } from '@wallpaperx/provider-setup/provider-state'
import { ProviderRow } from '@/components/providers/provider-row'
import { SettingsSection } from '@/components/settings/settings-section'
import { dataOf, rpcQuery } from '@/lib/rpc'

const ORDER = { installed: 0, unavailable: 1, 'needs-host-program': 2, coming: 3 } as const

/** Every provider, installed ones first, and whether each is set up here. */
export function ProvidersSection() {
  const data = useAtomValue(rpcQuery('wallpaper.getWallpapers'), dataOf)
  const providers = (data?.providers ?? []).toSorted(
    (a, b) => ORDER[providerState(a)] - ORDER[providerState(b)],
  )

  return (
    <SettingsSection id="providers" title="Providers">
      {providers.map((snapshot) => (
        <ProviderRow key={snapshot.id} snapshot={snapshot} />
      ))}
    </SettingsSection>
  )
}
