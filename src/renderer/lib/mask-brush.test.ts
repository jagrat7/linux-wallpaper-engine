import { describe, expect, it } from 'vite-plus/test'
import { MAKER_MAX_MASK_SIDE } from '@wallpaperx/contracts/maker'
import { blankMask, maskValue, startStroke, type Brush, type Mask } from './mask-brush'

const HARD: Brush = { mode: 'paint', amount: 255, size: 20, opacity: 1, hardness: 1 }
const at = ({ pixels, width }: Mask, x: number, y: number) => pixels[y * width + x]
/** How many pixels of a row or column are at least half painted. */
const across = (mask: Mask, row: number) =>
  Array.from({ length: mask.width }, (_, x) => at(mask, x, row)).filter((v) => v > 127).length
const down = (mask: Mask, column: number) =>
  Array.from({ length: mask.height }, (_, y) => at(mask, column, y)).filter((v) => v > 127).length

/** A mask black on its left half and white on its right, smoothed through these points. */
const edged = (points: number[], amount = 255) => {
  const mask = blankMask([200, 100])
  mask.pixels = mask.pixels.map((_, index) => (index % 200 < 100 ? 0 : 255))
  const smooth = startStroke(mask, { ...HARD, mode: 'smooth', size: 40, amount }, [200, 100])
  for (const x of points) smooth([x, 0])
  return mask
}

describe('blankMask', () => {
  it('is as large as the picture, or smaller in its shape when the picture is large', () => {
    expect(blankMask([300, 200])).toMatchObject({ width: 300, height: 200 })
    expect(blankMask([8192, 4096], 255)).toMatchObject({
      width: MAKER_MAX_MASK_SIDE,
      height: MAKER_MAX_MASK_SIDE / 2,
    })
  })
})

describe('startStroke', () => {
  it('paints a line between points measured from the middle of the picture, and tells where', () => {
    const mask = blankMask([200, 100])
    const paint = startStroke(mask, HARD, [200, 100])
    paint([-50, 0])
    const area = paint([50, 0])
    expect([50, 100, 149].map((x) => at(mask, x, 50))).toEqual([255, 255, 255])
    expect([at(mask, 30, 50), at(mask, 100, 30)]).toEqual([0, 0])
    expect(area.x).toBeGreaterThan(35)
    expect(area.x + area.width).toBeLessThan(165)
  })

  it('stays round on the canvas when the picture is stretched, at the size it is drawn', () => {
    // Drawn three times as wide as it is and half as tall
    const mask = blankMask([200, 200])
    startStroke(mask, { ...HARD, size: 60 }, [600, 100])([0, 0])
    expect(across(mask, 100)).toBe(20)
    expect(down(mask, 100)).toBe(120)
  })

  it('fades a soft edge, and keeps a hard one full up to it', () => {
    const [soft, hard] = [0, 1].map((hardness) => {
      const mask = blankMask([100, 100])
      startStroke(mask, { ...HARD, size: 60, hardness }, [100, 100])([0, 0])
      return mask
    })
    expect(at(hard, 75, 50)).toBe(255)
    expect(at(soft, 75, 50)).toBeGreaterThan(0)
    expect(at(soft, 75, 50)).toBeLessThan(60)
  })

  it('paints no deeper than its opacity where it crosses itself, but a second stroke does', () => {
    const mask = blankMask([100, 100])
    const brush = { ...HARD, opacity: 0.5 }
    const paint = startStroke(mask, brush, [100, 100])
    for (const x of [-20, 20, -20]) paint([x, 0])
    expect(at(mask, 50, 50)).toBe(128)
    startStroke(mask, brush, [100, 100])([0, 0])
    expect(at(mask, 50, 50)).toBe(192)
  })

  it('paints a grey level, lighter or darker than what is there, which can be picked up', () => {
    const mask = blankMask([100, 100], 200)
    startStroke(mask, { ...HARD, amount: 90 }, [200, 200])([50, 0])
    expect(maskValue(mask, [200, 200], [50, 0])).toBe(90)
    expect(maskValue(mask, [200, 200], [-50, 0])).toBe(200)
    expect(maskValue(mask, [200, 200], [101, 0])).toBeNull()
  })

  it('smooths an edge under the brush, the same however many moves the stroke came in', () => {
    const mask = edged([-40, 40])
    expect(at(mask, 97, 50)).toBeGreaterThan(60)
    expect(at(mask, 102, 50)).toBeLessThan(195)
    // Away from the edge, or from the brush, nothing changes
    expect([at(mask, 45, 50), at(mask, 155, 50)]).toEqual([0, 255])
    expect([at(mask, 97, 10), at(mask, 102, 10)]).toEqual([0, 255])
    expect(edged([-40, -20, 0, 20, 40]).pixels).toEqual(mask.pixels)
    expect(edged([-40, 40], 0).pixels).toEqual(edged([]).pixels)
  })

  it('erases to black, and leaves a mask alone when it misses the picture', () => {
    const mask = blankMask([100, 100], 255)
    startStroke(mask, { ...HARD, mode: 'erase' }, [100, 100])([0, 0])
    expect([at(mask, 50, 50), at(mask, 10, 10)]).toEqual([0, 255])
    const missed = startStroke(mask, HARD, [100, 100])([500, 0])
    expect(missed.width * missed.height).toBe(0)
  })
})
