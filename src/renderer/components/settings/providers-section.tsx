import { useQuery } from '@tanstack/react-query'
import { Blocks } from 'lucide-react'
import { providerState } from '@wallpaperx/contracts/utils/provider-state'
import { ImageRendererRow } from '@/components/providers/image-renderer-row'
import { ProviderRow } from '@/components/providers/provider-row'
import { SettingsSection } from '@/components/settings/settings-section'
import { rpcQuery } from '@/lib/rpc'

const ORDER = { installed: 0, unavailable: 1, 'needs-backend': 2, coming: 3 } as const

/** Every provider, installed ones first, and whether each is set up here, then the image renderer they share. */
export function ProvidersSection() {
  const { data } = useQuery(rpcQuery('wallpaper.getWallpapers'))
  const providers = (data?.providers ?? []).toSorted(
    (a, b) => ORDER[providerState(a)] - ORDER[providerState(b)],
  )
  const image = data?.renderers.find((renderers) => renderers.kind === 'image')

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
      {image && <ImageRendererRow renderers={image} />}
    </SettingsSection>
  )
}
