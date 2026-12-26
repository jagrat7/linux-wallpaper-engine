import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { ArrowDown, Star } from 'lucide-react'
import { WallpaperGridLayout } from '@/components/wallpaper/wallpaper-grid-layout'
import { IconButton } from '@/components/ui/icon-button'
import { toWallpaper } from '@/lib/utils'
import type { RemoteId, RemoteItem } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'

interface WorkshopDiscoverSectionProps {
  id: string
  title: string
  remote: RemoteId
  items: readonly RemoteItem[]
  /** The most tiles to show, enough to fill the section's rows. */
  limit: number
  totalResults: number
  isFavorite: boolean
  selectedKey?: WallpaperKey
  onCardClick: (wallpaper: Wallpaper) => void
  actions: WallpaperActions
  onFavoriteToggle: (sectionId: string) => void
  onSeeMore: (sectionId: string) => void
  columns: number
}

export function WorkshopDiscoverSection({
  id,
  title,
  remote,
  items,
  limit,
  totalResults,
  isFavorite,
  selectedKey,
  onCardClick,
  actions,
  onFavoriteToggle,
  onSeeMore,
  columns,
}: WorkshopDiscoverSectionProps) {
  // The same objects until the items change, so that a download's progress renders only its own tile
  const wallpapers = useMemo(
    () => items.slice(0, limit).map((item) => toWallpaper(item, remote)),
    [items, limit, remote],
  )
  const hasMore = totalResults > wallpapers.length

  return (
    <motion.section
      className="space-y-4"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
    >
      <div className="space-y-2">
        <div className="border-border flex items-center justify-between gap-3 border-b pb-2">
          <div className="flex items-baseline gap-3">
            <h2 className="text-xl font-semibold">{title}</h2>
            {hasMore && (
              <button
                type="button"
                onClick={() => onSeeMore(id)}
                className="text-muted-foreground hover:text-foreground text-xs transition-colors"
              >
                See more <ArrowDown className="inline-block size-3" />
              </button>
            )}
          </div>

          <IconButton
            icon={Star}
            size="sm"
            pressed={isFavorite}
            onClick={(e) => {
              e.stopPropagation()
              onFavoriteToggle(id)
            }}
            aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            className={isFavorite ? '[&>svg]:fill-current' : ''}
          />
        </div>
      </div>

      <WallpaperGridLayout
        wallpapers={wallpapers}
        isLoading={false}
        showCompatibilityDot={false}
        selectedKey={selectedKey}
        onCardClick={onCardClick}
        actions={actions}
        columns={columns}
      />
    </motion.section>
  )
}
