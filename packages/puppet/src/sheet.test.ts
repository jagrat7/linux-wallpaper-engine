import { describe, expect, it } from 'vite-plus/test'
import { compilePuppet } from './compile'
import { poseModel } from './pose'
import { carryOver, makeSheet, trim, type PlacedBitmap, type SheetPart } from './sheet'

const block = (x: number, y: number, width: number, height: number, color = 200): PlacedBitmap => ({
  x,
  y,
  width,
  height,
  rgba: new Uint8Array(width * height * 4).fill(color),
})
const body: SheetPart = {
  key: 'body',
  name: 'Body',
  joint: [50, 90],
  drawing: block(30, 20, 40, 80),
  order: 0,
}
const arm: SheetPart = {
  key: 'body/arm',
  name: 'Arm',
  parent: 'body',
  joint: [70, 40],
  drawing: block(60, 35, 40, 12, 100),
  order: 1,
  smooth: true,
}
const options = { texture: 'hero', largest: 4096 }
const canvas = { width: 120, height: 120 }

describe('makeSheet', () => {
  it('puts the parts back together where they were on the character', () => {
    const made = makeSheet([body, arm], canvas, options)
    const { width, height } = made.sheet
    const { model, sources } = compilePuppet(made.source, { size: [width, height] })
    const pose = poseModel(model)
    const { vertices } = made.source.puppet
    const reach = (island: number) => {
      const xs: number[] = []
      const ys: number[] = []
      sources.forEach((source, vertex) => {
        if (vertices[source].vertexisland !== island) return
        xs.push(pose.positions[vertex * 3] + 60)
        ys.push(60 - pose.positions[vertex * 3 + 1])
      })
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    }
    // The mesh goes a few pixels past what is drawn
    for (const [island, box] of [
      [1, [30, 20, 70, 100]],
      [2, [60, 35, 100, 47]],
    ] as const) {
      reach(island).forEach((side, index) => expect(Math.abs(side - box[index])).toBeLessThan(9))
    }
    // The arm is drawn over the body, and holds on to it at the shoulder
    expect(model.meshes[0].parts?.at(-1)?.bone).toBe(1)
    expect(vertices.some(({ weights = [] }) => weights[1] > 0.2)).toBe(true)
  })

  it('lines swapped drawings up with the first one', () => {
    const face: SheetPart = {
      ...body,
      drawing: undefined,
      swaps: [
        {
          key: 'eyes',
          name: 'Eyes',
          drawings: [
            { key: 'open', name: 'Open', ...block(40, 30, 20, 10) },
            { key: 'shut', name: 'Shut', ...block(42, 34, 16, 4) },
          ],
        },
      ],
    }
    const made = makeSheet([face], canvas, options)
    const [group] = made.source.puppet.appearancegroups ?? []
    const middle = (island: number) => {
      const xs = made.source.puppet.vertices
        .filter(({ vertexisland }) => vertexisland === island)
        .map(({ position }) => position[0])
      return (Math.min(...xs) + Math.max(...xs)) / 2
    }
    const [x] = group.appearances[1].offset
    // Both are drawn round the same middle on the character
    expect(Math.abs(middle(2) - x - middle(1))).toBeLessThan(6)
  })

  it('puts swapped drawings in their place on a part with a drawing of its own', () => {
    const eyes = {
      key: 'body/eyes',
      name: 'Eyes',
      drawings: [{ key: 'open', name: 'Open', ...block(40, 30, 10, 6) }],
    }
    const { source, sheet, bones } = makeSheet([{ ...body, swaps: [eyes] }], canvas, options)
    expect(source.puppet.bones).toMatchObject([{ name: 'Body' }, { name: 'Eyes', parent: 0 }])
    expect(bones).toEqual({ body: 1, 'body/eyes': 2 })
    const { model, sources } = compilePuppet(source, { size: [sheet.width, sheet.height] })
    const { positions } = poseModel(model)
    const across = sources.flatMap((from, vertex) =>
      source.puppet.vertices[from].vertexisland === 2 ? [positions[vertex * 3] + 60] : [],
    )
    expect(Math.abs((Math.min(...across) + Math.max(...across)) / 2 - 45)).toBeLessThan(3)
  })
})

describe('carryOver', () => {
  it('keeps motions and added bones when a part moves, and says what is gone', () => {
    const before = makeSheet([body, arm], canvas, options)
    const old = {
      ...before.source,
      puppet: {
        ...before.source.puppet,
        bones: [
          ...before.source.puppet.bones.map((bone) =>
            bone.id === 2 ? { ...bone, constraints: { se: true } } : bone,
          ),
          { id: 9, name: 'Hand', origin: [0, 0, 0], angles: [0, 0, 0], parent: 1 },
        ],
      },
      animations: [
        {
          id: 1,
          name: 'Wave',
          mode: 'loop' as const,
          fps: 30,
          length: 30,
          bones: [{ id: 2, angles: { c2: [{ frame: 0, value: 1 }] } }],
        },
      ],
    }
    const hat: SheetPart = { ...arm, key: 'body/hat', name: 'Hat', drawing: block(35, 5, 30, 10) }
    const next = makeSheet([body, hat, { ...arm, joint: [72, 42] }], canvas, options)
    const { source, lost } = carryOver(old, before.bones, next)
    const names = source.puppet.bones.map(({ id, name }) => [id, name])
    expect(names).toEqual([
      [1, 'Body'],
      [10, 'Hat'],
      [2, 'Arm'],
      [9, 'Hand'],
    ])
    expect(source.puppet.bones[2].constraints).toEqual({ se: true })
    expect(source.puppet.bones[3].parent).toBe(2)
    expect(source.animations?.[0].bones?.[0].id).toBe(2)
    expect(lost).toHaveLength(1)
    expect(() => compilePuppet(source)).not.toThrow()

    const without = carryOver(old, before.bones, makeSheet([body], canvas, options))
    expect(without.source.animations?.[0].bones).toEqual([])
    expect(without.lost.some((line) => line.includes('Hand'))).toBe(true)
  })
})

describe('trim', () => {
  it('cuts away what is see-through', () => {
    const bitmap = { ...block(10, 10, 4, 4, 0) }
    bitmap.rgba[(2 * 4 + 1) * 4 + 3] = 255
    expect(trim(bitmap)).toMatchObject({ x: 11, y: 12, width: 1, height: 1 })
    expect(trim(block(0, 0, 3, 3, 0))).toBeNull()
  })
})
