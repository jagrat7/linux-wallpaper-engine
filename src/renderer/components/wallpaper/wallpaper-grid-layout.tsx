import { FolderOpen, type LucideIcon } from 'lucide-react'

import { EmptyState } from '@/components/empty-state'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { WALLPAPER_GRID_SKELETON_ROWS } from '@wallpaperx/contracts/grid'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { wallpaperGridStyle } from '@/lib/utils'
import { WallpaperCard } from './wallpaper-card'
import { WallpaperGridSkeleton } from './wallpaper-grid-skeleton'

interface WallpaperGridLayoutProps {
  wallpapers: Wallpaper[]
  isLoading: boolean
  compatibilityMap?: Record<string, CompatibilityStatus>
  showCompatibilityDot?: boolean
  selectedKey?: WallpaperKey
  onCardClick: (wallpaper: Wallpaper) => void
  /** Puts a Download or Apply button on each tile. */
  actions?: WallpaperActions
  emptyIcon?: LucideIcon
  emptyMessage?: string
  emptySubMessage?: string
  columns: number
}

export function WallpaperGridLayout({
  wallpapers,
  isLoading,
  compatibilityMap,
  showCompatibilityDot = true,
  selectedKey,
  onCardClick,
  actions,
  emptyIcon: EmptyIcon = FolderOpen,
  emptyMessage = 'No wallpapers found',
  emptySubMessage,
  columns,
}: WallpaperGridLayoutProps) {
  if (isLoading) {
    return <WallpaperGridSkeleton columns={columns} rows={WALLPAPER_GRID_SKELETON_ROWS} />
  }

  if (wallpapers.length === 0) {
    return <EmptyState icon={EmptyIcon} title={emptyMessage} description={emptySubMessage} />
  }

  return (
    <div style={wallpaperGridStyle(columns)}>
      {wallpapers.map((wallpaper) => {
        const key = wallpaperKey(wallpaper.provider, wallpaper.id)
        return (
          <WallpaperCard
            key={key}
            wallpaper={wallpaper}
            selected={selectedKey === key}
            onClick={onCardClick}
            compatibilityStatus={compatibilityMap?.[key]}
            showCompatibilityDot={showCompatibilityDot}
            {...actions?.tileProps(wallpaper)}
            onAction={actions?.onTileAction}
            onClearError={actions?.clearError}
          />
        )
      })}
    </div>
  )
}
