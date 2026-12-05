import { WorkshopWallpaperDetails } from '@/components/workshop/workshop-wallpaper-details'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

interface WorkshopDetailsPanelProps {
  remote: RemoteId
  wallpaper: Wallpaper
  onClose: () => void
}

export function WorkshopDetailsPanel({ remote, wallpaper, onClose }: WorkshopDetailsPanelProps) {
  return <WorkshopWallpaperDetails remote={remote} wallpaper={wallpaper} onClose={onClose} />
}
