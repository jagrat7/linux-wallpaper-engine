import { useLayoutEffect, useRef, useState, type Key, type ReactNode } from 'react'
import { AnimatePresence } from 'framer-motion'
import { cn, columnsForWidth } from '@/lib/utils'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { DEFAULT_WALLPAPER_GRID_DENSITY } from '@wallpaperx/contracts/grid'

const WALLPAPER_DETAILS_MIN_WIDTH = 320 // matches the original Installed w-80 panel
const WALLPAPER_DETAILS_GAP = 16

interface WallpaperGridShellProps {
  /** `fullColumns` is the count without the details panel, so what is shown need not change when it opens. */
  children: (columns: number, gridWidth: number, fullColumns: number) => ReactNode
  details: ReactNode | null
  detailsKey?: Key
}

/**
 * Shared responsive shell for wallpaper grids and their details panel.
 *
 * The panel keeps the shared details width. The grid calculates its columns
 * from the space left beside it, so Installed and Workshop use the same card
 * minimums. The grid reflows in a single frame when the panel opens or closes;
 * only the panel itself animates.
 */
export function WallpaperGridShell({ children, details, detailsKey }: WallpaperGridShellProps) {
  const shellRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const hasDetails = details !== null
  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)

  useLayoutEffect(() => {
    const node = shellRef.current
    if (!node) return undefined

    const measure = () => setWidth(node.clientWidth)
    measure()

    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const density = settings?.wallpaperGridDensity ?? DEFAULT_WALLPAPER_GRID_DENSITY
  const gridWidth = hasDetails
    ? Math.max(0, width - WALLPAPER_DETAILS_MIN_WIDTH - WALLPAPER_DETAILS_GAP)
    : width
  const gridColumns = columnsForWidth(gridWidth, density)

  return (
    <div ref={shellRef} className="flex flex-1 items-start">
      <div className="h-fit min-w-0 flex-1">
        {children(gridColumns, gridWidth, columnsForWidth(width, density))}
      </div>

      <aside
        className={cn(
          'sticky top-(--filter-bar-space) shrink-0',
          // On close the column is released straight away, so the exiting
          // panel fades out over the grid's right edge instead of holding it.
          // Clipped a little outside it, so what lines up with its edge keeps its focus ring
          hasDetails
            ? 'overflow-clip [overflow-clip-margin:0.75rem]'
            : '*:absolute *:top-0 *:right-0',
        )}
        style={{
          width: hasDetails ? WALLPAPER_DETAILS_MIN_WIDTH : 0,
          marginLeft: hasDetails ? WALLPAPER_DETAILS_GAP : 0,
          pointerEvents: hasDetails ? 'auto' : 'none',
        }}
      >
        <AnimatePresence initial={false} mode="wait">
          {details && (
            <div
              key={detailsKey ?? 'wallpaper-details'}
              style={{ width: WALLPAPER_DETAILS_MIN_WIDTH }}
            >
              {details}
            </div>
          )}
        </AnimatePresence>
      </aside>
    </div>
  )
}
