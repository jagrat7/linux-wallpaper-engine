import { describe, expect, it } from 'vite-plus/test'
import { readMdl } from './mdl'
import { writeMdl } from './mdl-writer'
import { compilePuppet } from './puppet-source'

// The numbers are what Wallpaper Engine's own compiler made of the same sources
// (docs/re/formats/puppet-source.md)

const quad = [
  ['-32 -32 0', '0 1'],
  ['32 -32 0', '1 1'],
  ['32 32 0', '1 0'],
  ['-32 32 0', '0 0'],
]
const source = (puppet: object, bones: object[] = []) =>
  JSON.stringify({
    version: 'PUED0002',
    materialbasedirectory: 'materials/',
    puppet: {
      texture: '../materials/picture',
      material: 'picture',
      vertices: quad.map(([position, uvs], id) => ({ id, position, uvs })),
      faces: [
        [0, 1, 2],
        [0, 2, 3],
      ],
      bones: [{ name: 'Root', origin: '10 0 0', angles: '0 0 0', parent: -1 }],
      ...puppet,
    },
    animations: [{ id: 101, name: 'Move', mode: 'single', fps: 30, length: 2, bones }],
  })
const keys = (...values: [frame: number, value: number, step?: boolean][]) =>
  values.map(([frame, value, step]) => ({ frame, value, ...(step && { step }) }))
const places = (compiled: ReturnType<typeof compilePuppet>, bone = 0) =>
  [0, 1, 2].map((frame) => compiled.model.clips?.[0].tracks[bone][frame * 9])

describe('compilePuppet', () => {
  it('adds the keys of an animation to the bone’s rest, straight or held', () => {
    const move = (...values: Parameters<typeof keys>) =>
      compilePuppet(source({}, [{ id: 0, origin: { c0: keys(...values), c1: [], c2: [] } }]))
    expect(places(move([0, 0], [2, 20]))).toEqual([10, 20, 30])
    expect(places(move([0, 0], [2, 20, true]))).toEqual([10, 10, 30])
    const [track] = compilePuppet(
      source({}, [{ id: 0, angles: { c2: keys([0, 0], [2, Math.PI / 2]) } }]),
    ).model.clips![0].tracks
    // Place, turn and scale at the last frame
    expect(Array.from(track).slice(18)).toEqual([10, 0, 0, 0, 0, Math.PI / 2, 1, 1, 1])
  })

  it('names bones by id, hangs them by place, and poses them', () => {
    const { model } = compilePuppet(
      source({
        vertices: quad.map(([position, uvs]) => ({
          position,
          uvs,
          indices: '22 0 0 0',
          weights: '1 0 0 0',
        })),
        bones: [
          { id: 11, origin: '10 0 0', angles: '0 0 0', parent: -1 },
          { id: 22, origin: '20 0 0', angles: '0 0 0', parent: 0, constraints: { se: true } },
        ],
        referencepose: [{ id: 22, transform: '1 0 0 0 0 1 0 0 0 0 1 0 20 0 0 1' }],
      }),
    )
    expect(model.bones?.map(({ matrix }) => matrix[12])).toEqual([10, 30])
    expect(model.bones?.[1]).toMatchObject({ parent: 0, physics: '{"se":true}' })
    expect(Array.from(model.meshes[0].joints ?? []).slice(0, 4)).toEqual([1, 0, 0, 0])
    expect(model.meshes[0].positions[0]).toBe(-12)
  })

  it('makes a file the reader takes, and refuses other JSON', () => {
    const { model, material, texture } = compilePuppet(source({}))
    expect({ material, texture }).toEqual({
      material: 'materials/picture.json',
      texture: 'materials/picture',
    })
    expect(readMdl(writeMdl(model))).toEqual({
      materials: ['materials/picture.json'],
      puppet: true,
      bounds: [-32, -32, 0, 32, 32, 0],
      drawable: true,
      clips: [{ id: 101, name: 'Move', frames: 2, fps: model.clips?.[0].fps }],
      bones: model.bones?.map(({ name }) => name),
    })
    expect(() => compilePuppet('{"version": 1}')).toThrow(/not a puppet saved by/)
    const endless = source({}).replace('"length":2', '"length":1000000000')
    expect(() => compilePuppet(endless)).toThrow(/too long/)
  })
})
