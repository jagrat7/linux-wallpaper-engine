import { describe, expect, it } from 'vite-plus/test'
import {
  cutCharacter,
  cutLayers,
  fillSmoothly,
  followEdges,
  grow,
  holeBehind,
  holeBoxes,
  resize,
  withoutSpecks,
  type CutPart,
} from './pixels'

const [width, height] = [40, 30]
type Rect = readonly [number, number, number, number]
const inside = ([x, y, w, h]: Rect, at: number) => {
  const [column, row] = [at % width, Math.floor(at / width)]
  return column >= x && row >= y && column < x + w && row < y + h
}
const pick = (rect: Rect) =>
  Uint8Array.from({ length: width * height }, (_, at) => (inside(rect, at) ? 255 : 0))
/** Red on the left half and blue on the right. */
const picture = {
  width,
  height,
  rgba: Uint8Array.from({ length: width * height * 4 }, (_, at) => {
    const left = Math.floor(at / 4) % width < width / 2
    return [left ? 200 : 0, 0, left ? 0 : 200, 255][at % 4]
  }),
}
const part = (id: number, rect: Rect, rest: Partial<CutPart> = {}): CutPart => ({
  id,
  name: `Part ${id}`,
  picked: pick(rect),
  joint: [0, 0],
  ...rest,
})

describe('cutting a picture', () => {
  it('gives what two parts both cover to the one in front', () => {
    const layers = cutLayers(picture, [
      part(1, [5, 5, 10, 10]),
      part(2, [10, 5, 10, 10]),
      part(3, [0, 0, 0, 0]),
    ])
    expect(
      layers.map(({ part: { id }, bitmap: { x, y, width: w, height: h } }) => [id, x, y, w, h]),
    ).toEqual([
      [1, 5, 5, 10, 10],
      [2, 15, 5, 5, 10],
    ])
  })

  it('fills a hole from what is around it, and leaves the rest', () => {
    const hole = pick([4, 10, 6, 6])
    const painted = {
      ...picture,
      rgba: picture.rgba.map((value, at) => (hole[Math.floor(at / 4)] ? 99 : value)),
    }
    const filled = fillSmoothly(painted, hole)
    const at = (12 * width + 7) * 4
    expect(filled[at]).toBeGreaterThan(180)
    expect(filled[at + 1]).toBeLessThan(8)
    expect(filled[at + 3]).toBe(255)
    expect(filled.slice(0, 40)).toEqual(painted.rgba.slice(0, 40))
  })

  it('leaves the hole of a cut-out open where nothing is around it', () => {
    const clear = { width, height, rgba: new Uint8Array(width * height * 4) }
    expect(fillSmoothly(clear, pick([5, 5, 5, 5])).every((value) => value === 0)).toBe(true)
  })

  it('goes on under the part in front, at the joint they share', () => {
    const arm = part(2, [15, 10, 20, 6], { parent: 1, joint: [15, 13] })
    const body = part(1, [5, 4, 10, 24], { joint: [10, 20] })
    const [first, second] = cutCharacter(picture, [arm, body])
    expect(first).toMatchObject({ key: '1', name: 'Part 1', order: 1 })
    expect(second).toMatchObject({ key: '2', parent: '1', smooth: true, order: 2 })
    // The body reaches under the arm, in its own colour
    expect(first.drawing?.width).toBeGreaterThan(12)
    expect(second.drawing).toMatchObject({ x: 15, y: 10, width: 20, height: 6 })
    const { rgba = [], width: across = 0, y = 0 } = first.drawing ?? {}
    const under = ((13 - y) * across + 11) * 4
    expect([rgba[under], rgba[under + 1], rgba[under + 2]]).toEqual([200, 0, 0])
  })

  it('goes on under an arm across it, but not along one held away', () => {
    const across = part(2, [8, 10, 8, 4], { parent: 1, joint: [8, 12] })
    const away = part(3, [18, 6, 18, 4], { parent: 1, joint: [19, 8] })
    // The whole figure is picked, arms and all
    const body = part(1, [2, 2, 18, 26])
    const whole = body.picked.map((value, at) => Math.max(value, away.picked[at]))
    const drawing = cutCharacter(picture, [across, away, { ...body, picked: whole }])[0].drawing
    if (!drawing) throw new Error('nothing drawn')
    const alpha = (x: number, y: number) =>
      drawing.rgba[((y - drawing.y) * drawing.width + x - drawing.x) * 4 + 3]
    expect(alpha(12, 12)).toBe(255)
    expect(drawing.x + drawing.width).toBeLessThan(32)
  })

  it('fills far apart holes one at a time and near ones together', () => {
    const size = [640, 320] as const
    const hole = new Uint8Array(size[0] * size[1])
    for (const [x, y] of [
      [20, 20],
      [36, 20],
      [600, 280],
    ]) {
      for (let row = 0; row < 14; row++)
        hole.fill(255, (y + row) * size[0] + x, (y + row) * size[0] + x + 14)
    }
    const boxes = holeBoxes(hole, ...size)
    expect(boxes).toHaveLength(2)
    for (const box of boxes) {
      expect(box.x + box.width).toBeLessThanOrEqual(size[0])
      expect(box.y + box.height).toBeLessThanOrEqual(size[1])
    }
  })

  it('takes the rim of a part into the hole behind it', () => {
    const hole = holeBehind([part(1, [10, 10, 4, 4])], width, height)
    expect([hole[12 * width + 8], hole[12 * width + 5]]).toEqual([255, 0])
    expect(grow(pick([10, 10, 1, 1]), width, height, 1).filter(Boolean)).toHaveLength(9)
  })

  it('pulls a rough edge to the edge in the picture', () => {
    const light = Float32Array.from({ length: width * height }, (_, at) =>
      at % width < 20 ? 0.1 : 0.9,
    )
    // The model’s edge is three pixels off, and soft
    const rough = Float32Array.from(light, (_, at) =>
      Math.min(1, Math.max(0, ((at % width) - 13) / 8)),
    )
    const sharp = followEdges(rough, light, width, height, 6)
    expect(sharp[15 * width + 17]).toBeLessThan(90)
    expect(sharp[15 * width + 22]).toBeGreaterThan(200)
  })

  it('closes pinholes and drops specks', () => {
    const size = [100, 100] as const
    const picked = new Uint8Array(10_000)
    for (let row = 20; row < 60; row++) picked.fill(255, row * 100 + 20, row * 100 + 60)
    picked[4040] = 0
    picked[9090] = 255
    const clean = withoutSpecks(picked, ...size)
    expect([clean[4040], clean[9090], clean[4041], clean[0]]).toEqual([255, 0, 255, 0])
  })

  it('reads a map smoothly at another size', () => {
    expect([...resize([0, 100], [2, 1], [4, 1])]).toEqual([0, 25, 75, 100])
  })
})
