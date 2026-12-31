import { useMemo } from 'react'
import { ChevronRight, Star } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { ExpandingWallpaperGrid } from '@/components/wallpaper/expanding-wallpaper-grid'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { SHIFTS } from '@/lib/page-motion'
import { toWallpaper } from '@/lib/utils'
import { DISCOVER_SECTION_ROWS } from '@wallpaperx/contracts/grid'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { RemoteId, RemoteItem } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

const NONE: readonly RemoteItem[] = []

interface WorkshopHomeRowProps {
  title: string
  remote: RemoteId
  /** Undefined while they load. */
  items: readonly RemoteItem[] | undefined
  isFavorite: boolean
  selectedKey?: WallpaperKey
  onCardClick: (wallpaper: Wallpaper) => void
  onClose: () => void
  actions: WallpaperActions
  onFavoriteToggle: () => void
  onSeeAll: () => void
}

/** The start of one section on Browse's home view, such as Trending or Anime. */
export function WorkshopHomeRow({
  title,
  remote,
  items = NONE,
  isFavorite,
  selectedKey,
  onCardClick,
  onClose,
  actions,
  onFavoriteToggle,
  onSeeAll,
}: WorkshopHomeRowProps) {
  const isLoading = items === NONE
  // The same objects until the items change, so that a download's progress renders only its own tile
  const wallpapers = useMemo(() => items.map((item) => toWallpaper(item, remote)), [items, remote])
  if (!isLoading && wallpapers.length === 0) return null

  return (
    <section>
      <div {...SHIFTS} className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">
          <button
            type="button"
            title={`All of ${title}`}
            onClick={onSeeAll}
            className="hover:text-primary focus-visible:ring-ring flex items-center gap-1 rounded-md transition-colors focus-visible:ring-1 focus-visible:outline-none"
          >
            {title}
            <ChevronRight className="text-muted-foreground size-5" />
          </button>
        </h2>
        <IconButton
          icon={Star}
          size="sm"
          pressed={isFavorite}
          onClick={onFavoriteToggle}
          aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          className={isFavorite ? '[&>svg]:fill-current' : ''}
        />
      </div>
      <ExpandingWallpaperGrid
        wallpapers={wallpapers}
        maxRows={DISCOVER_SECTION_ROWS}
        isLoading={isLoading}
        showCompatibilityDot={false}
        selectedKey={selectedKey}
        onCardClick={onCardClick}
        onClose={onClose}
        actions={actions}
        emptyMessage=""
      />
    </section>
  )
}
