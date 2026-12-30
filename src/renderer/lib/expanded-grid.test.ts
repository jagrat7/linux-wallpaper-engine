import { describe, expect, it } from 'vite-plus/test'
import { expandedGrid, type GridCell } from './expanded-grid'

const cellsOf = ({ column, row, columns, rows }: GridCell) =>
  Array.from(
    { length: columns * rows },
    (_, i) => `${column + (i % columns)}:${row + Math.floor(i / columns)}`,
  )

describe('expandedGrid', () => {
  it('never puts two things in one place or outside the grid, wherever a tile opens', () => {
    for (const settings of [false, true])
      for (const [columns, tileSize] of [
        [1, 300],
        [2, 260],
        [3, 160],
        [5, 142],
        [8, 166],
        [14, 125],
      ])
        for (let open = 0; open < 40; open++) {
          const grid = expandedGrid({ count: 40, columns, tileSize, open, settings })
          const all = [...grid.tiles, ...(grid.settings ? [grid.settings] : [])]
          const taken = all.flatMap(cellsOf)
          expect(new Set(taken).size).toBe(taken.length)
          for (const cell of all) {
            expect(cell.column).toBeGreaterThanOrEqual(0)
            expect(cell.column + cell.columns).toBeLessThanOrEqual(columns)
            expect(cell.row + cell.rows).toBeLessThanOrEqual(grid.rows)
          }
        }
  })

  it('fills the rows of a short grid while a tile is open', () => {
    for (const settings of [false, true])
      for (let open = 0; open < 14; open++) {
        const base = { count: 14, extra: 14, columns: 7, tileSize: 180, open, settings }
        const { tiles, block, rows } = expandedGrid(base)
        const cells = [...tiles.filter((_, i) => i !== open), block!].flatMap(cellsOf)
        expect(new Set(cells).size).toBe(cells.length)
        expect(cells.length).toBe(rows * 7)
      }
  })

  it('leaves the rows above the open tile alone', () => {
    const base = { count: 40, columns: 8, tileSize: 166, settings: true } as const
    const closed = expandedGrid({ ...base, open: null })
    expect(expandedGrid({ ...base, open: 20 }).tiles.slice(0, 16)).toEqual(
      closed.tiles.slice(0, 16),
    )
  })
})
