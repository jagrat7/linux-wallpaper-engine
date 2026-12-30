import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useAtomValue } from '@effect/atom-react'
import { FolderOpen, type LucideIcon } from 'lucide-react'
import { BeforeMove } from '@/components/before-move'
import { EmptyState } from '@/components/empty-state'
import type { WallpaperActions } from '@/hooks/use-wallpaper-actions'
import { useTileMotion } from '@/hooks/use-tile-motion'
import { expandedGrid, type GridCell } from '@/lib/expanded-grid'
import { settlePage, SHIFTS } from '@/lib/page-motion'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { cn, columnsForWidth, findScrollParent } from '@/lib/utils'
import type { CompatibilityStatus } from '@wallpaperx/contracts/compatibility'
import { WALLPAPER_GRID_GAP, WALLPAPER_GRID_SKELETON_ROWS } from '@wallpaperx/contracts/grid'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { OpenWallpaper } from './details-card/open-wallpaper'
import { WallpaperDetails } from './details-card/wallpaper-details'
import { WallpaperCard } from './wallpaper-card'
import { WallpaperGridSkeleton } from './wallpaper-grid-skeleton'

const OVERSCAN = 3

interface ExpandingWallpaperGridProps {
  wallpapers: Wallpaper[]
  /** Shows this many rows, and more only to fill the ones an open wallpaper adds. */
  maxRows?: number
  isLoading: boolean
  compatibilityMap?: Record<string, CompatibilityStatus>
  showCompatibilityDot?: boolean
  selectedKey?: WallpaperKey
  onCardClick: (wallpaper: Wallpaper) => void
  onClose: () => void
  actions: WallpaperActions
  emptyIcon?: LucideIcon
  emptyMessage: string
  emptySubMessage?: string
  emptyAction?: ReactNode
}

/** A grid of wallpapers: one opens by growing where it is, and the others move out of its way. */
export function ExpandingWallpaperGrid({
  wallpapers,
  maxRows,
  isLoading,
  compatibilityMap,
  showCompatibilityDot = true,
  selectedKey,
  onCardClick,
  onClose,
  actions,
  emptyIcon = FolderOpen,
  emptyMessage,
  emptySubMessage,
  emptyAction,
}: ExpandingWallpaperGridProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const tilesRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ width: 0, height: 0, scrollEl: null as HTMLElement | null })
  const [firstRow, setFirstRow] = useState(0)
  const [opened, setOpened] = useState<{ key?: WallpaperKey; settings: boolean }>({
    settings: false,
  })
  if (opened.key !== selectedKey) setOpened({ key: selectedKey, settings: false })

  const openSettings = useCallback(
    (wallpaper: Wallpaper) => {
      setOpened({ key: wallpaperKey(wallpaper.provider, wallpaper.id), settings: true })
      onCardClick(wallpaper)
    },
    [onCardClick],
  )

  const density = useAtomValue(rpcQuery('settings.get'), dataOf)?.wallpaperGridDensity
  const columns = columnsForWidth(view.width, density)
  const step = (view.width + WALLPAPER_GRID_GAP) / columns
  const keys = useMemo(
    () => wallpapers.map(({ provider, id }) => wallpaperKey(provider, id)),
    [wallpapers],
  )
  const openIndex = selectedKey ? keys.indexOf(selectedKey) : -1
  const { settings } = opened
  const count = maxRows
    ? Math.min(keys.length, Math.max(columns * maxRows, openIndex + 1))
    : keys.length
  const grid = useMemo(
    () =>
      expandedGrid({
        count,
        extra: keys.length - count,
        columns,
        tileSize: step - WALLPAPER_GRID_GAP,
        open: openIndex < 0 ? null : openIndex,
        settings,
      }),
    [count, keys.length, columns, step, openIndex, settings],
  )

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    const scrollEl = findScrollParent(root)
    const measure = () =>
      setView({ width: root.clientWidth, height: scrollEl?.clientHeight ?? 0, scrollEl })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    if (scrollEl) observer.observe(scrollEl)
    return () => observer.disconnect()
  }, [])

  const { scrollEl } = view
  useEffect(() => {
    if (!scrollEl) return undefined
    const update = () => {
      const root = rootRef.current
      if (!root) return
      const above = scrollEl.getBoundingClientRect().top - root.getBoundingClientRect().top
      setFirstRow(Math.max(0, Math.floor(above / step)))
    }
    update()
    scrollEl.addEventListener('scroll', update, { passive: true })
    return () => scrollEl.removeEventListener('scroll', update)
  }, [scrollEl, step])

  const { block } = grid
  const blockTop = block && block.row * step
  const blockHeight = block && block.rows * step - WALLPAPER_GRID_GAP
  // At once, not smoothly: the tiles make the way themselves, each in its own time
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!scrollEl || !root) return
    settlePage()
    if (blockTop !== null && blockHeight !== null) {
      const style = getComputedStyle(scrollEl)
      const topBar = Number.parseFloat(style.scrollPaddingTop) || 0
      const bottomBar = Number.parseFloat(style.scrollPaddingBottom) || 0
      const top =
        scrollEl.scrollTop +
        root.getBoundingClientRect().top -
        scrollEl.getBoundingClientRect().top +
        blockTop
      const toTop = top - topBar
      const toBottom = top + blockHeight - scrollEl.clientHeight + bottomBar
      // All of it in view, or its top when it is taller than the view
      const target =
        toBottom > toTop ? toTop : Math.min(toTop, Math.max(toBottom, scrollEl.scrollTop))
      scrollEl.scrollTo({ top: target, behavior: 'instant' })
    }
    // Only when something opens or closes, or its row changes: not on every resize while it is open
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollEl, selectedKey, settings, columns])

  const move = `${openIndex < 0 ? '' : selectedKey} ${settings}`
  useTileMotion(tilesRef, {
    grid,
    keys,
    move,
    openKey: selectedKey ?? null,
    step,
    gap: WALLPAPER_GRID_GAP,
  })

  const styleOf = (cell: GridCell) => ({
    width: cell.columns * step - WALLPAPER_GRID_GAP,
    height: cell.rows * step - WALLPAPER_GRID_GAP,
    transform: `translate(${cell.column * step}px, ${cell.row * step}px)`,
  })

  // Far enough past the view that a tile pushed out of it is still drawn on its way
  const overscan = Math.max(OVERSCAN, block?.rows ?? 0)
  const lastRow = firstRow + Math.ceil(view.height / step) + overscan
  const open = openIndex < 0 ? undefined : wallpapers[openIndex]

  return (
    <div ref={rootRef}>
      <BeforeMove move={move} />
      {isLoading ? (
        <WallpaperGridSkeleton columns={columns} rows={maxRows ?? WALLPAPER_GRID_SKELETON_ROWS} />
      ) : wallpapers.length === 0 ? (
        <EmptyState
          icon={emptyIcon}
          title={emptyMessage}
          description={emptySubMessage}
          action={emptyAction}
        />
      ) : view.width === 0 ? null : (
        <div
          ref={tilesRef}
          {...SHIFTS}
          className="relative overflow-x-clip [overflow-anchor:none]"
          style={{ height: grid.rows * step - WALLPAPER_GRID_GAP }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented || !open) return
            event.preventDefault()
            onClose()
          }}
        >
          {wallpapers.slice(0, grid.tiles.length).map((wallpaper, i) => {
            const cell = grid.tiles[i]
            const isOpen = i === openIndex
            if (!isOpen && (cell.row > lastRow || cell.row < firstRow - overscan)) return null
            const key = keys[i]
            return (
              <div
                key={key}
                data-tile={key}
                data-wallpaper-path={wallpaper.path}
                className={cn(
                  'absolute top-0 left-0 overflow-hidden',
                  isOpen && 'z-3',
                  i >= count && 'transition-opacity duration-500 starting:opacity-0',
                )}
                style={styleOf(cell)}
              >
                {/* Stays under the open one, so that its picture never blinks */}
                <div inert={isOpen}>
                  <WallpaperCard
                    wallpaper={wallpaper}
                    selected={isOpen}
                    onClick={onCardClick}
                    compatibilityStatus={compatibilityMap?.[key]}
                    showCompatibilityDot={showCompatibilityDot}
                    {...actions.tileProps(wallpaper)}
                    onClearError={actions.clearError}
                    onSettings={openSettings}
                  />
                </div>
                {isOpen && (
                  <OpenWallpaper
                    wallpaper={wallpaper}
                    actions={actions}
                    onClose={onClose}
                    settingsOpen={settings}
                    onToggleSettings={() =>
                      setOpened((current) => ({ ...current, settings: !current.settings }))
                    }
                  />
                )}
              </div>
            )
          })}
          {open && grid.settings && (
            <div
              key={selectedKey}
              data-tile-panel
              className="absolute top-0 left-0 z-2"
              style={styleOf(grid.settings)}
            >
              <WallpaperDetails
                wallpaper={open}
                actions={actions}
                onUnsubscribe={onClose}
                from={
                  grid.settings.row > grid.tiles[openIndex].row
                    ? 'above'
                    : grid.settings.column < grid.tiles[openIndex].column
                      ? 'right'
                      : 'left'
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
