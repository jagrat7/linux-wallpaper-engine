import { WALLPAPER_GRID_GAP } from '@wallpaperx/contracts/grid'

/** A place in the grid, in whole tiles. */
export interface GridCell {
  column: number
  row: number
  columns: number
  rows: number
}

export interface ExpandedGrid {
  /** Where each tile goes, by its index. */
  tiles: GridCell[]
  settings: GridCell | null
  /** Everything the open tile takes up, with its settings. */
  block: GridCell | null
  rows: number
}

const PICTURE_SIZE = 490
const SETTINGS_WIDTH = 300
const SETTINGS_HEIGHT = 420

const at = (column: number, row: number, columns = 1, rows = 1): GridCell => ({
  column,
  row,
  columns,
  rows,
})

/**
 * Lays `count` square tiles of `tileSize` out with the one at `open` grown where it is. The others
 * make room sideways, out from under it, with only the columns at the end of the row going down.
 */
export function expandedGrid({
  count,
  extra = 0,
  columns,
  tileSize,
  open,
  settings,
  pictureSize = PICTURE_SIZE,
}: {
  count: number
  /** How many more tiles there are to fill the last row with while one is open. */
  extra?: number
  columns: number
  tileSize: number
  open: number | null
  settings: boolean
  /** About how large the open one gets, in px. */
  pictureSize?: number
}): ExpandedGrid {
  if (open === null) {
    return {
      tiles: Array.from({ length: count }, (_, i) => at(i % columns, Math.floor(i / columns))),
      settings: null,
      block: null,
      rows: Math.ceil(count / columns),
    }
  }

  const step = Math.max(1, tileSize + WALLPAPER_GRID_GAP)
  const homeColumn = open % columns
  const row = Math.floor(open / columns)
  const size = Math.min(columns, Math.max(2, Math.round(pictureSize / step)))
  const besideColumns = Math.ceil(SETTINGS_WIDTH / step)

  let picture = at(Math.min(homeColumn, columns - size), row, size, size)
  let panel: GridCell | null = null
  let block = picture
  if (settings && size + besideColumns <= columns) {
    const width = size + besideColumns
    const onLeft = picture.column + width > columns && picture.column >= besideColumns
    const start = onLeft
      ? picture.column - besideColumns
      : Math.min(picture.column, columns - width)
    block = at(start, row, width, size)
    picture = at(onLeft ? picture.column : start, row, size, size)
    panel = at(onLeft ? start : start + size, row, besideColumns, size)
  } else if (settings) {
    const height = Math.ceil(SETTINGS_HEIGHT / step)
    panel = at(picture.column, row + size, size, height)
    block = at(picture.column, row, size, size + height)
  }

  const tiles: GridCell[] = []
  const roomRight = columns - block.column - block.columns
  const toLeft = block.column > roomRight
  // Worked out for a push to the right, and mirrored for one to the left
  const mirror = (column: number) => (toLeft ? columns - 1 - column : column)
  const blockEnd = columns - Math.max(roomRight, block.column)
  const push = Math.min(columns - blockEnd, block.columns)
  const opened = mirror(homeColumn)
  const pushed = (column: number) => column >= blockEnd - push && column < columns - push
  const falls = (column: number) =>
    column >= columns - push || (column >= blockEnd - block.columns && column < blockEnd - push)
  // The open tile left its place free: the ones after it in its row go one tile less far
  const gapColumn = pushed(opened) ? columns - push : opened

  for (let i = 0; i < count; i++) {
    const column = mirror(i % columns)
    const home = Math.floor(i / columns)
    if (i === open) {
      tiles.push(picture)
    } else if (home === row && column === gapColumn) {
      tiles.push(at(mirror(column + push - 1), home))
    } else if (home >= row && falls(column)) {
      const filled = column === gapColumn ? 1 : 0
      tiles.push(at(mirror(column), home + block.rows - filled))
    } else if (home >= row && home < row + block.rows && pushed(column)) {
      const filled = home === row && pushed(opened) && column > opened ? 1 : 0
      tiles.push(at(mirror(column + push - filled), home))
    } else {
      tiles.push(at(mirror(column), home))
    }
  }

  // Near the end there is less to push down than room for it: each column closes up
  for (let column = 0; column < columns; column++) {
    let next = row
    const below = tiles
      .filter((tile) => tile !== picture && tile.column === column && tile.row >= row)
      .toSorted((a, b) => a.row - b.row)
    for (const tile of below) {
      const inBlock = column >= block.column && column < block.column + block.columns
      if (inBlock && next >= block.row && next < block.row + block.rows)
        next = block.row + block.rows
      tile.row = next++
    }
  }
  if (extra > 0) fillRows(tiles, { block, picture, columns, extra })

  return {
    tiles,
    settings: panel,
    block,
    rows: tiles.reduce((most, tile) => Math.max(most, tile.row + tile.rows), row + block.rows),
  }
}

/** Makes the last row a full one: tiles under it move up into the gaps, and `extra` new ones take the rest. */
function fillRows(
  tiles: GridCell[],
  {
    block,
    picture,
    columns,
    extra,
  }: { block: GridCell; picture: GridCell; columns: number; extra: number },
) {
  const others = tiles.filter((tile) => tile !== picture)
  const rows = Math.max(
    block.row + block.rows,
    Math.ceil((block.columns * block.rows + others.length) / columns),
  )
  const taken = new Set(others.map((tile) => tile.row * columns + tile.column))
  for (let row = block.row; row < block.row + block.rows; row++)
    for (let column = block.column; column < block.column + block.columns; column++)
      taken.add(row * columns + column)
  const under = others.filter((tile) => tile.row >= rows)
  let left = extra
  for (let i = 0; i < rows * columns; i++) {
    if (taken.has(i)) continue
    const cell = at(i % columns, Math.floor(i / columns))
    const tile = under.shift()
    if (tile) Object.assign(tile, cell)
    else if (left-- > 0) tiles.push(cell)
    else return
  }
}
