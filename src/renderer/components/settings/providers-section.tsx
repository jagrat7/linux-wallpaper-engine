import { useAtomValue } from '@effect/atom-react'
import { ProviderRow } from '@/components/providers/provider-row'
import { SettingsSection } from '@/components/settings/settings-section'
import { providerState } from '@/lib/provider-state'
import { dataOf, rpcQuery } from '@/lib/rpc'

const ORDER = { installed: 0, unavailable: 1, coming: 2 } as const

/** Every provider, installed ones first, and whether each can be used here. */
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
