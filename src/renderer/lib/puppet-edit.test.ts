import { describe, expect, it } from 'vite-plus/test'
import type { PuppetAnimation, PuppetSource } from '@wallpaperx/contracts/puppet'
import { compilePuppet } from '@wallpaperx/puppet/compile'
import { newPuppet } from '@wallpaperx/puppet/mesh'
import {
  addBone,
  cutVertices,
  keysOf,
  keyValue,
  moveKey,
  paintWeights,
  pickAppearance,
  removeBone,
  removeVertices,
  setPreset,
  setTies,
  valueAt,
  type Channel,
} from './puppet-edit'

const size = [100, 60] as const
const picture = { width: 100, height: 60, alpha: new Uint8Array(6000).fill(255) }
const plain = newPuppet('hero', picture)
/** Three bones in a row, over the ones a new puppet has. */
const shouldered = addBone([-30, 0], -1, 'Shoulder')(plain)
const elbowed = addBone([0, 0], idOf(shouldered, 'Shoulder'), 'Elbow')(shouldered)
const chained = addBone([30, 0], idOf(elbowed, 'Elbow'), 'Wrist')(elbowed)
function idOf({ puppet }: PuppetSource, name: string) {
  const id = puppet.bones.find((bone) => bone.name === name)?.id
  if (id === undefined) throw new Error(`no ${name}`)
  return id
}
const compile = (source: PuppetSource) => compilePuppet(source, { size }).model
const motion: PuppetAnimation = { id: 1, name: 'Wave', mode: 'loop', fps: 30, length: 20 }

describe('editing a puppet', () => {
  it('hangs what a removed bone held on the bone it hung on', () => {
    const [shoulder, elbow] = [idOf(chained, 'Shoulder'), idOf(chained, 'Elbow')]
    const tied = setTies(shoulder, [{ target: elbow, mode: 'transform' }])({
      ...chained,
      puppet: paintWeights(chained.puppet, elbow, [0, 0], { mode: 'add', size: 200, strength: 1 }),
      animations: [keyValue(motion, { of: 'bone', id: elbow, field: 'angles', axis: 2 }, 0, 1)],
    })
    const { puppet, animations } = removeBone(elbow)(tied)
    const names = puppet.bones.map(({ name }) => name)
    const wrist = puppet.bones[names.indexOf('Wrist')]
    expect(names).not.toContain('Elbow')
    expect(names[wrist.parent ?? -1]).toBe('Shoulder')
    expect(puppet.vertices.flatMap(({ indices = [] }) => indices)).not.toContain(elbow)
    expect(puppet.bones[names.indexOf('Shoulder')].blendrules).toEqual([])
    expect(animations?.[0].bones).toEqual([])
    expect(compile({ ...tied, puppet, animations }).bones).toHaveLength(names.length)
  })

  it('makes a rope of the bones above the one that ends it', () => {
    const { chains = [] } = compile(setPreset(idOf(chained, 'Wrist'), 'ikrope4')(chained))
    expect(chains).toMatchObject([{ rope: true }])
    expect(chains[0].joints.length).toBeGreaterThan(1)
  })

  it('paints weights that still add up, and never takes the last bone away', () => {
    const wrist = idOf(chained, 'Wrist')
    const dab = (mode: 'add' | 'subtract' | 'smooth', body = chained.puppet) =>
      paintWeights(body, wrist, [30, 0], { mode, size: 40, strength: 0.8 })
    const held = (body: PuppetSource['puppet']) =>
      body.vertices.map(({ indices = [], weights = [] }) =>
        weights.reduce((sum, weight, slot) => sum + (indices[slot] === wrist ? weight : 0), 0),
      )
    const added = dab('add')
    expect(Math.max(...held(added))).toBeGreaterThan(0.6)
    const removed = dab('subtract', added)
    expect(Math.max(...held(removed))).toBeLessThan(Math.max(...held(added)))
    for (const body of [added, removed, dab('smooth', added)]) {
      for (const { weights = [] } of body.vertices) {
        expect(weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 5)
      }
    }
  })

  it('cuts a piece off the mesh and removes points, and still compiles', () => {
    const { vertices, faces } = plain.puppet
    const right = new Set(vertices.flatMap(({ position }, at) => (position[0] >= 0 ? [at] : [])))
    const cut = cutVertices(right)(plain)
    expect(new Set(cut.puppet.vertices.map((vertex) => vertex.vertexisland)).size).toBe(2)
    expect(cut.puppet.faces).toHaveLength(faces.length)
    // No triangle reaches from one piece to the other
    for (const face of cut.puppet.faces) {
      const pieces = face.map((vertex) => cut.puppet.vertices[vertex].vertexisland)
      expect(new Set(pieces).size).toBe(1)
    }
    const fewer = removeVertices(new Set([0]))(cut)
    expect(fewer.puppet.vertices.length).toBeLessThan(cut.puppet.vertices.length)
    expect(compile(fewer).meshes[0].indices).toHaveLength(fewer.puppet.faces.length * 3)
  })

  it('keys a value where the playhead is, keeping what was there at the start', () => {
    const turn: Channel = { of: 'bone', id: 2, field: 'angles', axis: 2 }
    const keyed = keyValue(motion, turn, 10, 2)
    expect(keysOf(keyed, turn).map(({ frame, value }) => [frame, value])).toEqual([
      [0, 0],
      [10, 2],
    ])
    expect(valueAt(keyed, turn, 5)).toBeCloseTo(1)
    expect(keysOf(moveKey(keyed, turn, 10, 0), turn)).toMatchObject([{ frame: 0, value: 2 }])
    // Another channel of the same bone stays empty
    expect(keysOf(keyed, { of: 'bone', id: 2, field: 'origin', axis: 0 })).toEqual([])
  })

  it('swaps a drawing from a frame on, one at each', () => {
    const swapped = pickAppearance(pickAppearance(motion, 1, 8, 2), 1, 4, 3)
    const again = pickAppearance(swapped, 1, 8, 4)
    expect(again.appearanceselections).toEqual([
      {
        group: 1,
        keys: [
          { frame: 4, appearance: 3 },
          { frame: 8, appearance: 4 },
        ],
      },
    ])
    expect(pickAppearance(again, 1, 4, null).appearanceselections?.[0].keys).toHaveLength(1)
  })
})
