import { useLayoutEffect, useRef, useState, type Key, type ReactNode } from 'react'
import { AnimatePresence } from 'framer-motion'
import { cn, columnsForWidth } from '@/lib/utils'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { DEFAULT_WALLPAPER_GRID_DENSITY } from '@wallpaperx/contracts/grid'
import { PanelResizer, useSavedWidth } from './panel-resizer'

const WALLPAPER_DETAILS_MIN_WIDTH = 320 // matches the original Installed w-80 panel
const WALLPAPER_DETAILS_GAP = 16
// How far a resizable panel can go: its own controls still fit, and so does a card beside it
const PANEL_MIN_WIDTH = 256
const GRID_MIN_WIDTH = 256

interface WallpaperGridShellProps {
  /** `fullColumns` is the count without the details panel, so what is shown need not change when it opens. */
  children: (columns: number, gridWidth: number, fullColumns: number) => ReactNode
  details: ReactNode | null
  detailsKey?: Key
  /** Lets the panel's edge be dragged, and keeps its width under `storageKey`. */
  resize?: { label: string; storageKey: string }
}

/**
 * Shared responsive shell for wallpaper grids and their details panel.
 *
 * The panel keeps the shared details width, unless `resize` lets it be dragged. The grid calculates its columns
 * from the space left beside it, so Installed and Workshop use the same card
 * minimums. The grid reflows in a single frame when the panel opens or closes;
 * only the panel itself animates.
 */
export function WallpaperGridShell({
  children,
  details,
  detailsKey,
  resize,
}: WallpaperGridShellProps) {
  const shellRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const hasDetails = details !== null
  const saved = useSavedWidth(resize?.storageKey)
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
  const panelMax = Math.max(PANEL_MIN_WIDTH, width - WALLPAPER_DETAILS_GAP - GRID_MIN_WIDTH)
  const panelWidth =
    resize && saved.width !== null
      ? Math.min(panelMax, Math.max(PANEL_MIN_WIDTH, saved.width))
      : WALLPAPER_DETAILS_MIN_WIDTH
  const gridWidth = hasDetails ? Math.max(0, width - panelWidth - WALLPAPER_DETAILS_GAP) : width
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
          // The edge to drag sits half outside the panel.
          hasDetails ? !resize && 'overflow-hidden' : '*:absolute *:top-0 *:right-0',
        )}
        style={{
          width: hasDetails ? panelWidth : 0,
          marginLeft: hasDetails ? WALLPAPER_DETAILS_GAP : 0,
          pointerEvents: hasDetails ? 'auto' : 'none',
        }}
      >
        {resize && hasDetails && (
          <PanelResizer
            label={resize.label}
            width={panelWidth}
            min={PANEL_MIN_WIDTH}
            max={panelMax}
            onResize={saved.setWidth}
            onSave={saved.save}
          />
        )}
        <AnimatePresence initial={false} mode="wait">
          {details && (
            <div key={detailsKey ?? 'wallpaper-details'} style={{ width: panelWidth }}>
              {details}
            </div>
          )}
        </AnimatePresence>
      </aside>
    </div>
  )
}
