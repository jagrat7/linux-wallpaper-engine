import type { ExpandedGrid, GridCell } from './expanded-grid'
import { PAGE_EASING, PAGE_MS } from './page-motion'

const SLIDE_MS = 520
const MAX_DELAY_MS = 520

export interface TileLayout {
  openKey: string | null
  block: GridCell | null
  cells: ReadonlyMap<string, GridCell>
}

export const layoutOf = (
  keys: readonly string[],
  grid: ExpandedGrid,
  openKey: string | null,
): TileLayout => ({
  openKey,
  block: grid.block,
  cells: new Map(keys.map((key, i) => [key, grid.tiles[i]])),
})

interface Box {
  x: number
  y: number
  size: number
}

/** The `translate` property, so that whatever puts a tile in its place can use `transform`. */
const offset = (from: Box, to: Box) => `${from.x - to.x}px ${from.y - to.y}px`

/**
 * Slides the tiles in `container`, marked with `data-tile`, like the pieces of a mosaic from their
 * places in `before` to those in `after`. They already stand in the new ones.
 */
export function moveTiles(
  container: HTMLElement,
  before: TileLayout,
  after: TileLayout,
  {
    step,
    gap,
    shift,
  }: {
    /** A tile and the gap after it, in px. */
    step: number
    gap: number
    /** How far up the grid itself went at the same moment, in px: the tiles make that way too. */
    shift: number
  },
) {
  const block = after.block ?? before.block
  if (!block) return
  const boxOf = (cell: GridCell): Box => ({
    x: cell.column * step,
    y: cell.row * step,
    size: cell.columns * step - gap,
  })

  for (const tile of container.querySelectorAll<HTMLElement>('[data-tile]')) {
    const key = tile.dataset.tile ?? ''
    const oldCell = before.cells.get(key)
    const cell = after.cells.get(key)
    if (!oldCell || !cell) continue

    const running = tile.getAnimations().filter((one) => one.id === 'tile-motion')
    let start = boxOf(oldCell)
    if (running.length > 0) {
      const [x = 0, y = 0] = getComputedStyle(tile).translate.split(' ').map(Number.parseFloat)
      start = { x: start.x + (x || 0), y: start.y + (y || 0), size: tile.offsetWidth }
    }
    start.y += shift
    for (const one of running) one.cancel()
    const end = boxOf(cell)

    const run = (keyframes: Keyframe[], duration: number, delay = 0, easing = 'linear') =>
      tile.animate(keyframes, {
        id: 'tile-motion',
        duration,
        delay: Math.min(MAX_DELAY_MS, delay),
        easing,
        fill: 'backwards',
      })

    if (key === after.openKey || key === before.openKey) {
      const size = (box: Box) => ({ width: `${box.size}px`, height: `${box.size}px` })
      run(
        [
          { translate: offset(start, end), ...size(start) },
          { translate: '0 0', ...size(end) },
        ],
        PAGE_MS,
        0,
        PAGE_EASING,
      )
      continue
    }

    const changesRow = oldCell.row !== cell.row
    const changesColumn = oldCell.column !== cell.column

    if (Math.abs(start.x - end.x) + Math.abs(start.y - end.y) < 1) continue

    const columnsAway = Math.max(
      0,
      block.column - cell.column,
      cell.column - (block.column + block.columns - 1),
    )
    if (!changesRow && !changesColumn) {
      // Only the page moved. Column by column, so that no tile runs over the one above it
      run(
        [{ translate: offset(start, end) }, { translate: '0 0' }],
        SLIDE_MS,
        columnsAway * 45,
        PAGE_EASING,
      )
      continue
    }

    // Whole columns and whole rows, so that the pieces stay together. Whichever way frees the
    // space goes first: down before aside when one opens, and back in the other order
    const opens = after.openKey !== null
    const delay = changesRow
      ? columnsAway * 30 + (opens ? 0 : 130)
      : Math.max(0, cell.row - block.row) * 45 + (opens ? 90 : 0)
    run([{ translate: offset(start, end) }, { translate: '0 0' }], SLIDE_MS, delay, PAGE_EASING)
  }

  if (shift === 0) return
  for (const panel of container.querySelectorAll<HTMLElement>('[data-tile-panel]')) {
    panel.animate([{ translate: `0 ${shift}px` }, { translate: '0 0' }], {
      duration: PAGE_MS,
      easing: PAGE_EASING,
    })
  }
}
