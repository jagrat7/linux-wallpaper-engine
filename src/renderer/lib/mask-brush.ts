import { MAKER_MAX_MASK_SIDE } from '@wallpaperx/contracts/maker'

// Painting on an effect's mask: one byte per pixel, 0 where the effect does nothing and 255 where
// it is in full. Pure pixel work, so it runs the same in a test as on the canvas.

export interface Mask {
  width: number
  height: number
  pixels: Uint8Array
}

export interface Brush {
  /** Smooth blurs what is there instead of painting over it. */
  mode: 'paint' | 'erase' | 'smooth'
  /** The grey level paint leaves, or how far Smooth blurs, from 0 to 255. */
  amount: number
  /** Across, in canvas pixels. */
  size: number
  /** How far one stroke takes the mask there, from 0 to 1. */
  opacity: number
  /** The share of the brush, from its middle, that paints in full before its edge fades out. */
  hardness: number
}

/** Part of a mask, in its pixels; empty when it has no width. */
export interface MaskArea {
  x: number
  y: number
  width: number
  height: number
}

type Point = readonly [number, number]

// How far Smooth blurs at its full amount, in mask pixels
const BLUR = 5

/** A blank mask for a picture of this size, at a lower resolution when the picture is large. */
export function blankMask([width, height]: Point, value = 0): Mask {
  const scale = Math.min(1, MAKER_MAX_MASK_SIDE / Math.max(width, height))
  const size = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
  return { ...size, pixels: new Uint8Array(size.width * size.height).fill(value) }
}

/**
 * Starts a stroke on a mask. The function it returns paints from the last point to the next and
 * tells which part changed. Points are canvas pixels from the middle of the picture along its own
 * axes, and `size` is how large it is drawn there, so the brush stays round on a stretched picture.
 * A stroke that crosses itself paints no deeper than its opacity, but smooths on.
 */
export function startStroke(mask: Mask, brush: Brush, size: Point): (point: Point) => MaskArea {
  const { width, height, pixels } = mask
  const before = pixels.slice()
  const covered = new Float32Array(pixels.length)
  const target = brush.mode === 'paint' ? brush.amount : 0
  // One mask pixel in canvas pixels
  const [stepX, stepY] = [size[0] / width, size[1] / height]
  const pixel = Math.max(stepX, stepY)
  const radius = Math.max(brush.size, pixel) / 2
  // Even the hardest edge fades over a pixel, so it is not jagged
  const fade = Math.max(radius * (1 - brush.hardness), pixel)
  const reach = radius + pixel / 2
  const column = (x: number) => Math.min(width, Math.max(0, Math.round((x + size[0] / 2) / stepX)))
  const row = (y: number) => Math.min(height, Math.max(0, Math.round((y + size[1] / 2) / stepY)))
  const areaBetween = ([fromX, fromY]: Point, [toX, toY]: Point): MaskArea => {
    const [left, top] = [column(Math.min(fromX, toX) - reach), row(Math.min(fromY, toY) - reach)]
    return {
      x: left,
      y: top,
      width: column(Math.max(fromX, toX) + reach) - left,
      height: row(Math.max(fromY, toY) + reach) - top,
    }
  }

  // Every pixel under the brush on the way between two points, and how much of it the brush covers
  const sweep = (
    from: Point,
    to: Point,
    each: (index: number, cover: number, x: number, y: number) => void,
  ): MaskArea => {
    const [fromX, fromY] = from
    const [alongX, alongY] = [to[0] - fromX, to[1] - fromY]
    const length = alongX ** 2 + alongY ** 2
    const area = areaBetween(from, to)

    for (let y = area.y; y < area.y + area.height; y++) {
      const offsetY = (y + 0.5) * stepY - size[1] / 2 - fromY
      for (let x = area.x; x < area.x + area.width; x++) {
        const offsetX = (x + 0.5) * stepX - size[0] / 2 - fromX
        const share = length
          ? Math.min(1, Math.max(0, (offsetX * alongX + offsetY * alongY) / length))
          : 0
        const distance = Math.hypot(offsetX - share * alongX, offsetY - share * alongY)
        const inside = Math.min(1, (reach - distance) / fade)
        if (inside <= 0) continue
        const cover = inside * inside * (3 - 2 * inside)
        each(y * width + x, cover, x, y)
      }
    }
    return area
  }

  const blur = Math.round((BLUR * brush.amount) / 255)
  const source = pixels.slice()
  const smooth = (point: Point) => {
    // What is there now, as far around the brush as the blur reads
    const { y: top, height: rows } = areaBetween(point, point)
    const from = Math.max(0, top - blur) * width
    source.set(pixels.subarray(from, (top + rows + blur) * width), from)
    sweep(point, point, (index, cover, x, y) => {
      const [left, right] = [Math.max(0, x - blur), Math.min(width - 1, x + blur)]
      const [top, bottom] = [Math.max(0, y - blur) * width, Math.min(height - 1, y + blur) * width]
      const around =
        (source[top + left] +
          source[top + right] +
          source[bottom + left] +
          source[bottom + right]) /
        4
      pixels[index] = Math.round(source[index] + (around - source[index]) * cover * brush.opacity)
    })
  }

  let last: Point | null = null
  if (brush.mode === 'smooth') {
    // Once every quarter of its radius, so a stroke smooths the same however fast it is drawn
    const spacing = Math.max(radius / 4, pixel)
    return (point) => {
      if (!last) smooth(point)
      const from = last ?? point
      const [dx, dy] = [point[0] - from[0], point[1] - from[1]]
      const distance = Math.hypot(dx, dy)
      last = from
      for (let along = spacing; along <= distance; along += spacing) {
        last = [from[0] + (dx * along) / distance, from[1] + (dy * along) / distance]
        smooth(last)
      }
      return areaBetween(from, last)
    }
  }
  return (point) => {
    const from = last ?? point
    last = point
    return sweep(from, point, (index, cover) => {
      if (cover <= covered[index]) return
      covered[index] = cover
      pixels[index] = Math.round(before[index] + (target - before[index]) * cover * brush.opacity)
    })
  }
}

/** The mask's value under a point, or null when the point is off the picture. */
export function maskValue(mask: Mask, size: Point, [x, y]: Point): number | null {
  const column = Math.floor((x / size[0] + 0.5) * mask.width)
  const row = Math.floor((y / size[1] + 0.5) * mask.height)
  if (column < 0 || column >= mask.width || row < 0 || row >= mask.height) return null
  return mask.pixels[row * mask.width + column]
}

/** A mask as grey pixels, or as a tint that shows over the preview where the effect is. */
export function maskImage(mask: Mask, area: MaskArea, tint = false): ImageData {
  const image = new ImageData(area.width, area.height)
  // Whole pixels at a time, as a large brush changes a million of them per move: 0xAABBGGRR
  const colors = new Uint32Array(image.data.buffer)
  for (let index = 0; index < colors.length; index++) {
    const row = area.y + Math.floor(index / area.width)
    const value = mask.pixels[row * mask.width + area.x + (index % area.width)]
    colors[index] = tint
      ? (Math.round(value * 0.55) << 24) | 0x5028ff
      : 0xff000000 | (value * 0x010101)
  }
  return image
}
