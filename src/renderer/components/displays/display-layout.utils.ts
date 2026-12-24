import type { Display } from '@wallpaperx/contracts/display'

type Box = Pick<Display, 'name' | 'x' | 'y' | 'width' | 'height'>

/** Where the map draws each screen, in percent of the map. */
export interface DisplayLayout {
  /** The map's width over its height. */
  aspectRatio: number
  screens: { name: string; left: number; top: number; width: number; height: number }[]
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

// Side by side in the order given, centered on one line
function inRow(displays: readonly Box[]): Box[] {
  const tallest = Math.max(...displays.map(({ height }) => height))
  let x = 0
  return displays.map((display) => {
    const placed = { ...display, x, y: (tallest - display.height) / 2 }
    x += display.width
    return placed
  })
}

/**
 * Lays `displays` out to scale. Positions that cannot be real (a detection
 * fallback that knows none, or screens on top of each other) are dropped for a row.
 */
export function layoutDisplays(displays: readonly Display[]): DisplayLayout {
  if (displays.length === 0) return { aspectRatio: 1, screens: [] }
  const unplaced =
    displays.some(({ degraded }) => degraded) ||
    displays.some((a, index) => displays.slice(index + 1).some((b) => overlaps(a, b)))
  const boxes = unplaced ? inRow(displays) : displays

  const left = Math.min(...boxes.map(({ x }) => x))
  const top = Math.min(...boxes.map(({ y }) => y))
  const width = Math.max(...boxes.map((box) => box.x + box.width)) - left
  const height = Math.max(...boxes.map((box) => box.y + box.height)) - top

  return {
    aspectRatio: width / height,
    screens: boxes.map((box) => ({
      name: box.name,
      left: ((box.x - left) / width) * 100,
      top: ((box.y - top) / height) * 100,
      width: (box.width / width) * 100,
      height: (box.height / height) * 100,
    })),
  }
}
