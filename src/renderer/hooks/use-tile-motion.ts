import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { ExpandedGrid } from '@/lib/expanded-grid'
import { movePage } from '@/lib/page-motion'
import { layoutOf, moveTiles, type TileLayout } from '@/lib/tile-motion'

interface TileMotion {
  grid: ExpandedGrid
  /** Every wallpaper's key, in the grid's order. */
  keys: readonly string[]
  /** Changes when a wallpaper opens, closes or shows its settings; nothing else moves the tiles. */
  move: string
  openKey: string | null
  /** A tile and the gap after it, in px. */
  step: number
  gap: number
}

/** Animates the tiles in `container` whenever a wallpaper opens, closes or shows its settings. */
export function useTileMotion(
  container: RefObject<HTMLElement | null>,
  { grid, keys, move, openKey, step, gap }: TileMotion,
) {
  const last = useRef<{ move: string; layout: TileLayout } | null>(null)

  useLayoutEffect(() => {
    const before = last.current
    const layout = layoutOf(keys, grid, openKey)
    last.current = { move, layout }
    const tiles = container.current
    if (!tiles || !before || before.move === move) return
    movePage(tiles, (shift) => moveTiles(tiles, before.layout, layout, { step, gap, shift }))
  }, [container, grid, keys, move, openKey, step, gap])
}
