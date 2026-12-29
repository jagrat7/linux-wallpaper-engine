import type { PuppetConstraints, PuppetSource } from '@wallpaperx/contracts/puppet'
import { describe, expect, it } from 'vite-plus/test'
import { compilePuppet } from './compile'
import { multiply, placed } from './matrix'
import { keysFor, poseModel } from './pose'

/** Bones in a row, 100 apart, with a triangle on the last. */
const arm = (
  constraints: Record<number, PuppetConstraints>,
  animation: Partial<NonNullable<PuppetSource['animations']>[number]> = {},
) =>
  compilePuppet({
    version: 'PUED0002',
    puppet: {
      texture: 'arm',
      vertices: [
        [200, 0],
        [210, 0],
        [200, 10],
      ].map(([x, y]) => ({
        position: [x, y, 0],
        uvs: [0, 0],
        indices: [3, 0, 0, 0],
        weights: [1, 0, 0, 0],
      })),
      faces: [[0, 1, 2]],
      bones: [0, 1, 2].map((index) => ({
        id: index + 1,
        origin: [index * 100, 0, 0],
        angles: [0, 0, 0],
        parent: index - 1,
        ...(constraints[index] && { constraints: constraints[index] }),
      })),
      controllers: [{ id: 3, type: 1, origin: [100, 80, 0], angles: [0, 0, 0] }],
    },
    animations: [{ id: 1, name: 'Move', mode: 'loop', fps: 30, length: 10, ...animation }],
  }).model
const at = (matrix: number[]) => [matrix[12], matrix[13]].map((part) => Math.round(part))
const key = (value: number) => ({ c0: [{ frame: 0, value }] })

describe('poseModel', () => {
  it('turns what hangs on a bone with it', () => {
    const model = arm(
      {},
      { bones: [{ id: 2, angles: { c2: [{ frame: 0, value: Math.PI / 2 }] } }] },
    )
    const pose = poseModel(model, model.clips?.[0])
    expect(at(pose.world[2])).toEqual([100, 100])
    expect(Array.from(pose.positions.slice(0, 2), Math.round)).toEqual([100, 100])
  })

  it('bends an arm to its target, on the side of its other controller', () => {
    const model = arm(
      { 2: { ik: true, ikd: 2 } },
      { controllers: [{ id: 3, type: 0, origin: key(-80) }] },
    )
    const pose = poseModel(model, model.clips?.[0])
    expect(at(pose.world[2])).toEqual([120, 0])
    expect(at(pose.world[1])).toEqual([60, 80])
  })

  it('keeps a joint within its limits', () => {
    const model = arm(
      { 1: { ikce: true, ikrmin: Math.PI - 0.5, ikrmax: Math.PI }, 2: { ik: true, ikd: 2 } },
      { controllers: [{ id: 3, type: 0, origin: key(-150) }] },
    )
    const { world } = poseModel(model, model.clips?.[0])
    const turn = Math.atan2(world[1][1], world[1][0]) - Math.atan2(world[0][1], world[0][0])
    expect(Math.abs(turn)).toBeLessThanOrEqual(0.501)
  })

  it('ties a bone to another by the amount an animation says', () => {
    const model = arm(
      { 2: { blendrules: [{ target: '1' }] } },
      { blendrules: [{ id: 3, target: 1, animation: [{ frame: 0, value: 0.5 }] }] },
    )
    expect(at(poseModel(model, model.clips?.[0]).world[2])).toEqual([100, 0])
  })
})

describe('keysFor', () => {
  it('finds the keys that put a bone where it was dragged', () => {
    const target = placed([130, 40, 0], [0, 0, 0.7])
    const parent = placed([100, 0, 0], [0, 0, 0.2])
    const keys = keysFor(target, parent, { origin: [20, 0, 0], angles: [0, 0, 0.1] })
    const local = placed(
      keys.origin.map((part, axis) => part + [20, 0, 0][axis]),
      keys.angles.map((part, axis) => part + [0, 0, 0.1][axis]),
    )
    multiply(parent, local).forEach((part, index) => expect(part).toBeCloseTo(target[index]))
  })
})
