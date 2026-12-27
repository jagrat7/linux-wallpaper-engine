import { MAKER_MAX_MASK_SIDE, type MakerPaint } from '@wallpaperx/contracts/maker'

// Painting on an effect's texture. Pure pixel work, so it runs the same in a test as on the canvas.

/**
 * What a slot's texture holds, one byte per channel. A mask is 0 where the effect does nothing and
 * 255 where it is in full, and a depth map 0 where the picture is furthest. A flow map's red and
 * green say how far the picture moves across and down, against its direction: 127 is still and 0 is
 * full speed right or down. A colour is RGBA.
 */
const CHANNELS: Record<MakerPaint, number> = { mask: 1, depth: 1, flow: 2, color: 4 }

export interface Mask {
  kind: MakerPaint
  width: number
  height: number
  pixels: Uint8Array
}

/**
 * What a stroke does. Paint leaves the brush's amount or colour, or on a flow map the direction the
 * brush moves in; Fixed, Spin, Spread and Pinch are other directions. Smooth blurs what is there.
 */
export type BrushMode = 'paint' | 'erase' | 'smooth' | 'fixed' | 'spin' | 'spread' | 'pinch'

/** The modes a texture of each kind takes, as Wallpaper Engine offers them, and erasing. */
export const BRUSH_MODES: Record<MakerPaint, readonly BrushMode[]> = {
  mask: ['paint', 'erase', 'smooth'],
  depth: ['paint', 'erase', 'smooth'],
  flow: ['paint', 'fixed', 'spin', 'spread', 'pinch', 'smooth', 'erase'],
  color: ['paint'],
}

export interface Brush {
  mode: BrushMode
  /** The grey level paint leaves, how fast a flow is, or how far Smooth blurs, from 0 to 255. */
  amount: number
  /** What paint leaves on a colour texture, as `#rrggbb`. */
  color: string
  /** Where Fixed flows on the picture, in degrees: 0 is right and 90 is up. */
  angle: number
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
// A flow turns to follow the brush over this many mask pixels, so a shaky hand still paints a line
const TURN = 20
const STILL = 127

/** A flow's red or green, for a speed from -1 to 1 along its axis. */
const flowValue = (speed: number) =>
  Math.round(Math.min(255, Math.max(0, STILL - speed * (speed < 0 ? 128 : 127))))

/**
 * A mask for a picture of this size that has none yet, at a lower resolution when the picture is
 * large: a flow that is still, black depth, white, or a mask that is 0 or `value` everywhere.
 */
export function blankMask([width, height]: Point, kind: MakerPaint = 'mask', value = 0): Mask {
  const scale = Math.min(1, MAKER_MAX_MASK_SIDE / Math.max(width, height))
  const size = {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
  const fill = { mask: value, depth: 0, flow: STILL, color: 255 }[kind]
  const pixels = new Uint8Array(size.width * size.height * CHANNELS[kind]).fill(fill)
  return { kind, ...size, pixels }
}

/**
 * Starts a stroke on a mask. The function it returns paints from the last point to the next and
 * tells which part changed. Points are canvas pixels from the middle of the picture along its own
 * axes, and `size` is how large it is drawn there, so the brush stays round on a stretched picture.
 * A stroke that crosses itself paints no deeper than its opacity, but smooths on.
 */
export function startStroke(mask: Mask, brush: Brush, size: Point): (point: Point) => MaskArea {
  const { kind, width, height, pixels } = mask
  const channels = CHANNELS[kind]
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

  // Every pixel under the brush on the way between two points: how much of it the brush covers, and
  // how far it is from the middle of the brush at its nearest, in canvas pixels
  const sweep = (
    from: Point,
    to: Point,
    each: (index: number, cover: number, awayX: number, awayY: number) => void,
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
        const awayX = offsetX - share * alongX
        const awayY = offsetY - share * alongY
        const inside = Math.min(1, (reach - Math.sqrt(awayX * awayX + awayY * awayY)) / fade)
        if (inside <= 0) continue
        each(y * width + x, inside * inside * (3 - 2 * inside), awayX, awayY)
      }
    }
    return area
  }

  let last: Point | null = null
  if (brush.mode === 'smooth') {
    const blur = Math.round((BLUR * brush.amount) / 255)
    const source = pixels.slice()
    const smooth = (point: Point) => {
      // What is there now, as far around the brush as the blur reads
      const area = areaBetween(point, point)
      const from = Math.max(0, area.y - blur) * width * channels
      source.set(pixels.subarray(from, (area.y + area.height + blur) * width * channels), from)
      sweep(point, point, (index, cover) => {
        const x = index % width
        const y = (index - x) / width
        const [left, right] = [Math.max(0, x - blur), Math.min(width - 1, x + blur)]
        const top = Math.max(0, y - blur) * width
        const bottom = Math.min(height - 1, y + blur) * width
        for (let channel = 0; channel < channels; channel++) {
          const at = (place: number) => source[place * channels + channel]
          const around =
            (at(top + left) + at(top + right) + at(bottom + left) + at(bottom + right)) / 4
          const now = at(index)
          pixels[index * channels + channel] = Math.round(
            now + (around - now) * cover * brush.opacity,
          )
        }
      })
    }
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

  const before = pixels.slice()
  const covered = new Float32Array(width * height)

  if (kind === 'flow' && brush.mode !== 'erase') {
    // What the stroke leaves where it covers a pixel in full. Its direction changes along the way,
    // so a later part of the stroke takes over from an earlier one
    const wanted = new Float32Array(pixels.length)
    const strength = brush.amount / 255
    const angle = (brush.angle * Math.PI) / 180
    let [headingX, headingY] = brush.mode === 'fixed' ? [Math.cos(angle), -Math.sin(angle)] : [0, 0]
    // How the picture moves at a pixel: along the heading, and by how far it is from the middle of
    // the brush, straight out of it and around it
    const out = brush.mode === 'spread' ? 1 : brush.mode === 'pinch' ? -1 : 0
    const around = brush.mode === 'spin' ? 1 : 0

    return (point) => {
      const from = last ?? point
      const [dx, dy] = [(point[0] - from[0]) / stepX, (point[1] - from[1]) / stepY]
      const moved = Math.hypot(dx, dy)
      if (brush.mode === 'paint') {
        last = from
        // Nothing to follow until the brush moves
        if (moved < 1) return { ...areaBetween(point, point), width: 0 }
        const turn = Math.min(1, moved / TURN)
        const [x, y] = [
          headingX * (1 - turn) + (dx / moved) * turn,
          headingY * (1 - turn) + (dy / moved) * turn,
        ]
        const length = Math.hypot(x, y) || 1
        headingX = x / length
        headingY = y / length
      }
      last = point
      const renewal = 1 - Math.exp((-2 * moved * pixel) / radius)

      return sweep(from, point, (index, cover, awayX, awayY) => {
        const share = covered[index] ? cover * renewal : 1
        if (cover > covered[index]) covered[index] = cover
        const depth = covered[index] * brush.opacity
        const right = headingX + (out * awayX + around * awayY) / brush.size
        const down = headingY + (out * awayY - around * awayX) / brush.size
        const red = index * 2
        const green = red + 1
        wanted[red] += (flowValue(right * strength) - wanted[red]) * share
        wanted[green] += (flowValue(down * strength) - wanted[green]) * share
        pixels[red] = Math.round(before[red] + (wanted[red] - before[red]) * depth)
        pixels[green] = Math.round(before[green] + (wanted[green] - before[green]) * depth)
      })
    }
  }

  const target =
    kind === 'color'
      ? [1, 3, 5]
          .map((digit) => Number.parseInt(brush.color.slice(digit, digit + 2), 16))
          .concat(255)
      : kind === 'flow'
        ? [STILL, STILL]
        : [brush.mode === 'paint' ? brush.amount : 0]
  return (point) => {
    const from = last ?? point
    last = point
    return sweep(from, point, (index, cover) => {
      if (cover <= covered[index]) return
      covered[index] = cover
      for (let channel = 0; channel < channels; channel++) {
        const place = index * channels + channel
        pixels[place] = Math.round(
          before[place] + (target[channel] - before[place]) * cover * brush.opacity,
        )
      }
    })
  }
}

/** A mask's grey level under a point, or null when the point is off the picture. */
export function maskValue(mask: Mask, size: Point, [x, y]: Point): number | null {
  const column = Math.floor((x / size[0] + 0.5) * mask.width)
  const row = Math.floor((y / size[1] + 0.5) * mask.height)
  if (column < 0 || column >= mask.width || row < 0 || row >= mask.height) return null
  return mask.pixels[(row * mask.width + column) * CHANNELS[mask.kind]]
}

/** Reads a picture's RGBA pixels as a mask of the given kind. */
export function maskFrom(mask: Mask, rgba: Uint8ClampedArray): Mask {
  const channels = CHANNELS[mask.kind]
  const pixels = mask.pixels.map(
    (_, place) => rgba[Math.floor(place / channels) * 4 + (place % channels)],
  )
  return { ...mask, pixels }
}

/** Which way the picture moves at a mask's pixel, with its speed from 0 to 1 as the length. */
export function flowDirection({ pixels, width }: Mask, x: number, y: number): Point {
  const place = (y * width + x) * 2
  return [(STILL - pixels[place]) / 127, (STILL - pixels[place + 1]) / 127]
}

/**
 * A mask's pixels as the picture it is saved as, or as `overlay` shows them over the preview: a tint
 * where the effect is, and a depth or colour half see-through. A flow shows as arrows instead.
 */
export function maskImage(mask: Mask, area: MaskArea, overlay = false): ImageData {
  const { kind, pixels, width } = mask
  const channels = CHANNELS[kind]
  const image = new ImageData(area.width, area.height)
  // Whole pixels at a time, as a large brush changes a million of them per move: 0xAABBGGRR
  const colors = new Uint32Array(image.data.buffer)
  for (let index = 0; index < colors.length; index++) {
    const row = area.y + Math.floor(index / area.width)
    const place = (row * width + area.x + (index % area.width)) * channels
    const value = pixels[place]
    if (kind === 'mask' && overlay) {
      colors[index] = (Math.round(value * 0.55) << 24) | 0x5028ff
      continue
    }
    const alpha = kind === 'color' ? pixels[place + 3] : 255
    const rgb =
      kind === 'color'
        ? (pixels[place + 2] << 16) | (pixels[place + 1] << 8) | value
        : kind === 'flow'
          ? (pixels[place + 1] << 8) | value
          : value * 0x010101
    colors[index] = ((overlay ? alpha >> 1 : alpha) << 24) | rgb
  }
  return image
}
