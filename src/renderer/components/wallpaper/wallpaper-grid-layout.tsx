import { type ReactNode } from 'react'
import { FolderOpen, type LucideIcon } from 'lucide-react'

import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/empty-state'
import type { Wallpaper } from '../../../shared/contracts/wallpaper'
import type { CompatibilityStatus } from '../../../shared/contracts/compatibility'
import { wallpaperKey } from '../../../shared/utils/wallpaper-key'
import { WALLPAPER_GRID_SKELETON_COUNT } from '../../../shared/contracts/grid'
import { useGlass } from '@/hooks/use-glass'
import { WallpaperGridCardItem } from './wallpaper-grid-card-item'

interface WallpaperGridLayoutProps {
  wallpapers: Wallpaper[]
  isLoading: boolean
  compatibilityMap?: Record<string, CompatibilityStatus>
  showCompatibilityDot?: boolean
  selectedId?: string
  isSelected?: (wallpaper: Wallpaper) => boolean
  onCardClick: (wallpaper: Wallpaper) => void
  emptyIcon?: LucideIcon
  emptyMessage?: string
  emptySubMessage?: string
  renderCardOverlay?: (wallpaper: Wallpaper) => ReactNode
  columns: number
}

export function WallpaperGridLayout({
  wallpapers,
  isLoading,
  compatibilityMap,
  showCompatibilityDot = true,
  selectedId,
  isSelected,
  onCardClick,
  emptyIcon: EmptyIcon = FolderOpen,
  emptyMessage = 'No wallpapers found',
  emptySubMessage,
  renderCardOverlay,
  columns,
}: WallpaperGridLayoutProps) {
  // Resolved once for the whole grid — cards must not subscribe individually.
  const glass = useGlass()
  const gridStyle = { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }

  if (isLoading) {
    return (
      <div className="grid gap-4" style={gridStyle}>
        {Array.from({ length: WALLPAPER_GRID_SKELETON_COUNT }).map((_, i) => (
          <Skeleton key={i} className="aspect-square rounded-xl" />
        ))}
      </div>
    )
  }

  if (wallpapers.length === 0) {
    return <EmptyState icon={EmptyIcon} title={emptyMessage} description={emptySubMessage} />
  }

  return (
    <div className="grid gap-4" style={gridStyle}>
      {wallpapers.map((wallpaper) => (
        <WallpaperGridCardItem
          key={wallpaper.id}
          wallpaper={wallpaper}
          selected={isSelected?.(wallpaper) ?? selectedId === wallpaper.id}
          onClick={onCardClick}
          compatibilityStatus={compatibilityMap?.[wallpaperKey(wallpaper.provider, wallpaper.id)]}
          showCompatibilityDot={showCompatibilityDot}
          glassClassName={glass}
          overlay={renderCardOverlay?.(wallpaper)}
        />
      ))}
    </div>
  )
}
