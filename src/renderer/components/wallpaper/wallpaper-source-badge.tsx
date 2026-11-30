import { memo } from 'react'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperSource } from '@wallpaperx/contracts/utils/wallpaper-source'
import { ProviderIcon } from '@/components/providers/provider-icon'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const SHORT_LABELS = { 'workshop-item': 'Workshop', preset: 'Preset' } as const

/** Where a library wallpaper came from, as a small chip over its thumbnail. */
export const WallpaperSourceBadge = memo(function WallpaperSourceBadge({
  wallpaper,
}: {
  wallpaper: Pick<Wallpaper, 'provider' | 'workshopId'>
}) {
  const source = wallpaperSource(wallpaper)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="overlay" className="absolute top-2 left-2 text-[11px]">
          <ProviderIcon id={wallpaper.provider} />
          {source.detail ? SHORT_LABELS[source.detail.kind] : source.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {source.detail?.kind === 'preset' ? 'Ships with Wallpaper Engine' : source.label}
      </TooltipContent>
    </Tooltip>
  )
})
