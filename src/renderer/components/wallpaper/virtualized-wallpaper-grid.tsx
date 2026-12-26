import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { FolderOpen, type LucideIcon } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { EmptyState } from '@/components/empty-state'
import { WallpaperCard } from './wallpaper-card'
import { WallpaperGridSkeleton } from './wallpaper-grid-skeleton'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { WallpaperGridDensity } from '@wallpaperx/contracts/grid'
import { WALLPAPER_GRID_GAP, WALLPAPER_GRID_SKELETON_ROWS } from '@wallpaperx/contracts/grid'
import { findScrollParent, columnsForWidth } from '@/lib/utils'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'

const OVERSCAN = 3 // rows rendered beyond the viewport to smooth scrolling

export interface VirtualizedWallpaperGridHandle {
  /** Scroll the row containing the given wallpaper path into view. */
  scrollToPath: (path: string) => void
}

interface VirtualizedWallpaperGridProps {
  wallpapers: Wallpaper[]
  isLoading: boolean
  compatibilityMap?: Record<string, CompatibilityStatus>
  showCompatibilityDot?: boolean
  selectedKey?: WallpaperKey
  isSelected?: (wallpaper: Wallpaper) => boolean
  onCardClick: (wallpaper: Wallpaper) => void
  /** Puts an Apply button on each tile; without it a tile only opens or selects. */
  actions?: WallpaperActions
  emptyIcon?: LucideIcon
  emptyMessage?: string
  emptySubMessage?: string
  emptyAction?: ReactNode
  renderCardOverlay?: (wallpaper: Wallpaper) => ReactNode
  columns?: number
  /** Available width from the shell, updated in the same render as its columns. */
  width?: number
  density?: WallpaperGridDensity
  ref?: Ref<VirtualizedWallpaperGridHandle>
}

export function VirtualizedWallpaperGrid({
  wallpapers,
  isLoading,
  compatibilityMap,
  showCompatibilityDot = true,
  selectedKey,
  isSelected,
  onCardClick,
  actions,
  emptyIcon: EmptyIcon = FolderOpen,
  emptyMessage = 'No wallpapers found',
  emptySubMessage,
  emptyAction,
  renderCardOverlay,
  columns: columnsOverride,
  width: widthOverride,
  density,
  ref,
}: VirtualizedWallpaperGridProps) {
  const parentRef = useRef<HTMLDivElement>(null)
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null)
  const [measuredWidth, setWidth] = useState(0)
  const [scrollMargin, setScrollMargin] = useState(0)

  // Resolve the scroll container once mounted.
  useLayoutEffect(() => {
    setScrollEl(findScrollParent(parentRef.current))
  }, [])

  // Track container width (drives column count) and the list's offset within the
  // scroll element (scrollMargin) so rows position correctly below the banner.
  useLayoutEffect(() => {
    const node = parentRef.current
    if (!node) return undefined

    const measure = () => {
      setWidth(node.clientWidth)
      if (scrollEl) {
        const parentRect = node.getBoundingClientRect()
        const scrollRect = scrollEl.getBoundingClientRect()
        setScrollMargin(scrollEl.scrollTop + parentRect.top - scrollRect.top)
      }
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [scrollEl])

  // Breakpoints are applied to the container width (not the viewport), so the
  // column count adapts when side panels narrow the grid.
  // Use the shell's width immediately, even if its column count stays the same.
  // Waiting for ResizeObserver would paint a frame with the old row geometry.
  const width = widthOverride ?? measuredWidth
  const columns = columnsOverride ?? columnsForWidth(width, density)
  const cardWidth = columns > 0 ? (width - WALLPAPER_GRID_GAP * (columns - 1)) / columns : 0
  const rowHeight = cardWidth + WALLPAPER_GRID_GAP // cards are square (aspect-square)
  const rowCount = Math.ceil(wallpapers.length / columns)

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollEl,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN,
    scrollMargin,
  })

  // Re-measure rows when geometry changes (column count / width).
  useLayoutEffect(() => {
    virtualizer.measure()
  }, [virtualizer, columns, rowHeight])

  useImperativeHandle(
    ref,
    () => ({
      scrollToPath: (path: string) => {
        const index = wallpapers.findIndex((w) => w.path === path)
        if (index < 0 || columns === 0) return
        virtualizer.scrollToIndex(Math.floor(index / columns), {
          align: 'center',
          behavior: 'auto',
        })
      },
    }),
    [virtualizer, wallpapers, columns],
  )

  const rows = (
    <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
      {virtualizer.getVirtualItems().flatMap((virtualRow) => {
        const start = virtualRow.index * columns
        const rowItems = wallpapers.slice(start, start + columns)
        // Keep cards in one keyed sibling list. Nesting them under row keys
        // remounts thumbnails whenever a column change moves a card to a new row.
        return rowItems.map((wallpaper, column) => {
          const key = wallpaperKey(wallpaper.provider, wallpaper.id)
          return (
            <div
              key={key}
              data-wallpaper-path={wallpaper.path}
              style={{
                position: 'absolute',
                top: 0,
                left: column * (cardWidth + WALLPAPER_GRID_GAP),
                width: cardWidth,
                transform: `translateY(${virtualRow.start - scrollMargin}px)`,
              }}
            >
              <WallpaperCard
                wallpaper={wallpaper}
                selected={isSelected?.(wallpaper) ?? selectedKey === key}
                onClick={onCardClick}
                compatibilityStatus={compatibilityMap?.[key]}
                showCompatibilityDot={showCompatibilityDot}
                {...actions?.tileProps(wallpaper)}
                onAction={actions?.onTileAction}
                onClearError={actions?.clearError}
              />
              {renderCardOverlay?.(wallpaper)}
            </div>
          )
        })
      })}
    </div>
  )

  // The parentRef div is now always mounted so the layout effects above can
  // resolve the scroll parent and attach the ResizeObserver on first mount.
  return (
    <div ref={parentRef}>
      {isLoading ? (
        <WallpaperGridSkeleton columns={columns} rows={WALLPAPER_GRID_SKELETON_ROWS} />
      ) : wallpapers.length === 0 ? (
        <EmptyState
          icon={EmptyIcon}
          title={emptyMessage}
          description={emptySubMessage}
          action={emptyAction}
        />
      ) : (
        rows
      )}
    </div>
  )
}
