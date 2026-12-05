import { HardDrive, Layers, Monitor } from 'lucide-react'
import { type Wallpaper } from '../wallpaper-card'
import { formatFileSize } from '@/lib/utils'
import { WALLPAPER_TYPE_OPTIONS } from '@wallpaperx/contracts/wallpaper'
import { WallpaperSourceRow } from './wallpaper-source-row'

export function WallpaperMetadata({ wallpaper }: { wallpaper: Wallpaper }) {
  return (
    <div className="border-border mt-4 space-y-2 border-t pt-4">
      <WallpaperSourceRow wallpaper={wallpaper} />

      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground flex items-center gap-2">
          <Layers className="size-4" />
          Type
        </span>
        <span>
          {WALLPAPER_TYPE_OPTIONS.find((option) => option.value === wallpaper.type)?.label}
        </span>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground flex items-center gap-2">
          <Monitor className="size-4" />
          Resolution
        </span>
        <span>
          {wallpaper.resolution.label ??
            (wallpaper.resolution.width > 0 && wallpaper.resolution.height > 0
              ? `${wallpaper.resolution.width}x${wallpaper.resolution.height}`
              : 'N/A')}
        </span>
      </div>

      {wallpaper.fileSize > 0 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground flex items-center gap-2">
            <HardDrive className="size-4" />
            Size
          </span>
          <span>{formatFileSize(wallpaper.fileSize)}</span>
        </div>
      )}
    </div>
  )
}
