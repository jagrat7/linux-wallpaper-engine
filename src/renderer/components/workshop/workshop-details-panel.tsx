import { WorkshopWallpaperDetails } from '@/components/workshop/workshop-wallpaper-details'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

interface WorkshopDetailsPanelProps {
  remote: RemoteId
  wallpaper: Wallpaper
  actions: WallpaperActions
  onClose: () => void
}

export function WorkshopDetailsPanel(props: WorkshopDetailsPanelProps) {
  return <WorkshopWallpaperDetails {...props} />
}
