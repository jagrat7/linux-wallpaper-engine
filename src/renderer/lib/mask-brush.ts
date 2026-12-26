import { MAKER_MAX_MASK_SIDE } from '@wallpaperx/contracts/maker'

// Painting on an effect's mask: one byte per pixel, 0 where the effect does nothing and 255 where
// it is in full. Pure pixel work, so it runs the same in a test as on the canvas.

export interface Mask {
  width: number
  height: number
  pixels: Uint8Array
}

export interface Brush {
  mode: 'paint' | 'erase'
  /** Across, in canvas pixels. */
  size: number
  /** How far one stroke takes the mask to white or black, from 0 to 1. */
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
 * A stroke that crosses itself paints no deeper than its opacity.
 */
export function startStroke(mask: Mask, brush: Brush, size: Point): (point: Point) => MaskArea {
  const { width, height, pixels } = mask
  const before = pixels.slice()
  const covered = new Float32Array(pixels.length)
  const target = brush.mode === 'paint' ? 255 : 0
  // One mask pixel in canvas pixels
  const [stepX, stepY] = [size[0] / width, size[1] / height]
  const pixel = Math.max(stepX, stepY)
  const radius = Math.max(brush.size, pixel) / 2
  // Even the hardest edge fades over a pixel, so it is not jagged
  const fade = Math.max(radius * (1 - brush.hardness), pixel)
  const reach = radius + pixel / 2
  const column = (x: number) => Math.min(width, Math.max(0, Math.round((x + size[0] / 2) / stepX)))
  const row = (y: number) => Math.min(height, Math.max(0, Math.round((y + size[1] / 2) / stepY)))
  let last: Point | null = null

  return (point) => {
    const [fromX, fromY] = last ?? point
    const [toX, toY] = point
    last = point
    const [alongX, alongY] = [toX - fromX, toY - fromY]
    const length = alongX ** 2 + alongY ** 2
    const [left, right] = [
      column(Math.min(fromX, toX) - reach),
      column(Math.max(fromX, toX) + reach),
    ]
    const [top, bottom] = [row(Math.min(fromY, toY) - reach), row(Math.max(fromY, toY) + reach)]

    for (let y = top; y < bottom; y++) {
      const offsetY = (y + 0.5) * stepY - size[1] / 2 - fromY
      for (let x = left; x < right; x++) {
        const offsetX = (x + 0.5) * stepX - size[0] / 2 - fromX
        const share = length
          ? Math.min(1, Math.max(0, (offsetX * alongX + offsetY * alongY) / length))
          : 0
        const distance = Math.hypot(offsetX - share * alongX, offsetY - share * alongY)
        const inside = Math.min(1, (reach - distance) / fade)
        if (inside <= 0) continue
        const cover = inside * inside * (3 - 2 * inside)
        const index = y * width + x
        if (cover <= covered[index]) continue
        covered[index] = cover
        pixels[index] = Math.round(before[index] + (target - before[index]) * cover * brush.opacity)
      }
    }
    return { x: left, y: top, width: right - left, height: bottom - top }
  }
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
