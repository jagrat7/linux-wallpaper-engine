import { useNavigate } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import { ExternalLink, Package, Store } from 'lucide-react'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperSource } from '@wallpaperx/contracts/utils/wallpaper-source'
import { ProviderIcon } from '@/components/providers/provider-icon'
import { Button } from '@/components/ui/button'
import { rpcMutation } from '@/lib/rpc'

/** Where a wallpaper came from: its provider, linking to Settings → Providers, and its Workshop item or preset. */
export function WallpaperSourceRow({
  wallpaper,
}: {
  wallpaper: Pick<Wallpaper, 'provider' | 'workshopId'>
}) {
  const navigate = useNavigate()
  const openExternal = useMutation(rpcMutation('window.openExternal'))
  const { label, detail } = wallpaperSource(wallpaper)

  return (
    <>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground flex items-center gap-2">
          <Store className="size-4" />
          Source
        </span>
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0 text-sm has-[>svg]:px-0"
          onClick={() => navigate({ to: '/settings' })}
        >
          <ProviderIcon id={wallpaper.provider} />
          {label}
        </Button>
      </div>

      {detail?.kind === 'workshop-item' && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground flex items-center gap-2">
            <ProviderIcon id="steam" className="size-4" />
            Workshop item
          </span>
          <Button
            variant="link"
            size="xs"
            className="h-auto p-0 font-mono text-sm has-[>svg]:px-0"
            aria-label={`${detail.workshopId}, open in Steam`}
            title="Open in Steam"
            onClick={() => openExternal.mutate({ url: detail.url })}
          >
            {detail.workshopId}
            <ExternalLink />
          </Button>
        </div>
      )}

      {detail?.kind === 'preset' && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground flex items-center gap-2">
            <Package className="size-4" />
            Preset
          </span>
          <span>Ships with Wallpaper Engine</span>
        </div>
      )}
    </>
  )
}
