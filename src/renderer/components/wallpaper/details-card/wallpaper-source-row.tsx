import { useAtomSet } from '@effect/atom-react'
import { ExternalLink, Store } from 'lucide-react'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperSource } from '@wallpaperx/contracts/utils/wallpaper-source'
import { ProviderIcon } from '@/components/providers/provider-icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { rpcMutation } from '@/lib/rpc'

const openExternalAtom = rpcMutation('window.openExternal')

/** Where a wallpaper came from: its provider, opening the Workshop item when there is one, or marked as a preset or the user's project. */
export function WallpaperSourceRow({
  wallpaper,
}: {
  wallpaper: Pick<Wallpaper, 'provider' | 'workshopId' | 'path'>
}) {
  const openExternal = useAtomSet(openExternalAtom)
  const { label, detail } = wallpaperSource(wallpaper)

  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-muted-foreground flex items-center gap-2">
        <Store className="size-4" />
        Source
      </span>

      {detail?.kind === 'workshop-item' ? (
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0 text-sm has-[>svg]:px-0"
          title={`Open Workshop item ${detail.workshopId}`}
          aria-label={`${label}, open Workshop item ${detail.workshopId}`}
          onClick={() => openExternal({ url: detail.url })}
        >
          <ProviderIcon id={wallpaper.provider} className="size-3.5" />
          {label}
          <ExternalLink />
        </Button>
      ) : (
        <span className="flex items-center gap-1.5">
          <ProviderIcon id={wallpaper.provider} className="size-3.5" />
          {label}
          {detail?.kind === 'preset' && (
            <Badge variant="secondary" title="Ships with Wallpaper Engine">
              Preset
            </Badge>
          )}
          {detail?.kind === 'project' && (
            <Badge
              variant="secondary"
              title="Saved from the Create page or Wallpaper Engine's editor"
            >
              Your project
            </Badge>
          )}
        </span>
      )}
    </div>
  )
}
