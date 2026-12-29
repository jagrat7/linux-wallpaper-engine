import { describe, expect, it } from 'vite-plus/test'
import { compilePuppet as compile, parsePuppet } from './compile'

const compilePuppet = (source: string) => compile(parsePuppet(source))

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
    expect(model.bones?.[1]).toMatchObject({
      parent: 0,
      physics: '{"se":true,"tp":"100.00000 0.00000 0"}',
    })
    expect(Array.from(model.meshes[0].joints ?? []).slice(0, 4)).toEqual([1, 0, 0, 0])
    expect(model.meshes[0].positions[0]).toBe(-12)
  })

  it('names the files it needs, and refuses other JSON', () => {
    const { material, texture } = compilePuppet(source({}))
    expect({ material, texture }).toEqual({
      material: 'materials/picture.json',
      texture: 'materials/picture',
    })
    expect(() => compilePuppet('{"version": 1}')).toThrow(/not a puppet saved by/)
    const endless = source({}).replace('"length":2', '"length":1000000000')
    expect(() => compilePuppet(endless)).toThrow(/too long/)
  })

  it('follows the handles of a key, and runs the end of a loop into its start', () => {
    const bent = [
      { frame: 0, value: 0, front: { x: 1, y: 30 } },
      { frame: 10, value: 0, back: { x: -1, y: 30 } },
    ]
    const move = (animation: object) => {
      const file = JSON.parse(source({}, [{ id: 0, origin: { c0: bent } }]))
      Object.assign(file.animations[0], { length: 20 }, animation)
      return Array.from(compilePuppet(JSON.stringify(file)).model.clips![0].tracks[0])
    }
    // Halfway along a cubic curve whose handles both reach 30 up: three quarters of that
    expect(move({})[5 * 9]).toBeCloseTo(10 + 22.5, 3)
    expect(move({})[15 * 9]).toBe(10)
    const loop = move({ mode: 'loop', wraploop: true })
    expect(loop[20 * 9]).toBe(loop[0])
  })

  it('keeps what an animation does not key where the reference pose put it', () => {
    const { model } = compilePuppet(
      source({ referencepose: [{ id: 0, transform: '1 0 0 0 0 1 0 0 0 0 1 0 7 0 0 1' }] }, [
        { id: 0, origin: { c1: keys([0, 3]) } },
      ]),
    )
    expect(Array.from(model.clips?.[0].tracks[0] ?? []).slice(0, 2)).toEqual([17, 3])
    expect(model.unposed?.positions[0]).toBe(-32)
  })

  it('ties bones together: chains, controllers, blend rules, opacity and order', () => {
    const { model } = compilePuppet(
      source(
        {
          bones: ['0 0 0', '10 0 0', '20 0 0', '30 0 0'].map((origin, id) => ({
            id: id + 1,
            origin,
            angles: '0 0 0',
            parent: id - 1,
            ...(id === 2 && { constraints: { ik: true, ikd: 2, preset: 'ik2limbs' } }),
            ...(id === 3 && { blendrules: [{ target: '1', mode: 'origin' }] }),
            ...(id === 0 && { priority: 7, priorityoffset: 3 }),
          })),
          controllers: [{ id: 3, type: 1, origin: '10 50 0', angles: '0 0 0' }],
        },
        [
          { id: 1, alpha: keys([0, 0.5]) },
          { id: 2, alpha: keys([0, 0.5]), priorityoffset: keys([0, 0], [2, 4]) },
        ],
      ).replace(
        '"length":2',
        '"length":2,"blendrules":[{"id":4,"target":1,"animation":[{"frame":0,"value":1}]}]',
      ),
    )
    expect(model.chains).toEqual([{ joints: [0, 1, 2], length: 20, rope: false, stretch: true }])
    expect(model.controllers?.map(({ kind, matrix }) => [kind, matrix[12], matrix[13]])).toEqual([
      [0, 20, 0],
      [1, 10, 50],
    ])
    expect(model.rules).toEqual([{ bone: 3, target: 0, placeOnly: true }])
    // The first bone is drawn last, and its offset moves those on it too
    expect(model.priorities).toEqual([303, 3, 103, 203])
    const [clip] = model.clips ?? []
    expect(clip.rules).toEqual([[1, 1, 1]])
    // A bone fades with the one it hangs on
    expect(clip.alphas?.map((samples) => samples[0])).toEqual([0.5, 0.25, 0.25, 0.25])
    expect(clip.priorities?.[2]).toEqual([0, 2, 4])
  })

  it('blends between the sets of an expression, and masks parts where paint is', () => {
    const second = quad.map(([position, uvs], id) => ({
      id: id + 10,
      position,
      uvs: uvs === '0 1' ? '0 0.9' : uvs,
      vertexisland: 2,
    }))
    const puppet = {
      vertices: [
        ...quad.map(([position, uvs], id) => ({ id, position, uvs, vertexisland: 1 })),
        ...second,
      ],
      faces: [
        [0, 1, 2],
        [4, 5, 6],
      ],
      blendshapes: [
        { id: 5, name: 'Bend', vertices: [{ id: 2, offset: '12 0 0', alpha: 0.5 }] },
        { id: 6, name: 'Unused', vertices: [{ id: 2, offset: '1 0 0', alpha: 1 }] },
      ],
      expressions: [
        {
          id: 9,
          blendshapematrix: [
            { x: 1, blendshapes: { 5: 1 } },
            { x: 2, blendshapes: {} },
          ],
        },
      ],
      clippingmasks: [{ id: 4, texture: 'masks/paint', invert: true }],
      vertexislands: [{ id: 2, clippingmaskid: 4, clippingmaskblendmode: 'additive' }],
    }
    const file = source(puppet).replace(
      '"length":2',
      '"length":2,"expressionchannels":[{"id":9,"animation":[{"frame":0,"value":0},{"frame":2,"value":2}]}]',
    )
    const { model } = compile(parsePuppet(file), {
      mask: () => ({ width: 1, height: 1, data: [255] }),
    })
    expect(model.morphs?.map(({ name }) => name)).toEqual(['Bend'])
    expect([...(model.morphs?.[0].vertices ?? [])]).toEqual([[2, [12, 0, 0, 0.5]]])
    expect(model.clips?.[0].morphs).toEqual([{ morph: 0, weights: [0, 1, 0] }])
    expect(model.meshes[0].masks).toEqual([
      {
        id: 4,
        texture: 'masks/paint',
        invert: true,
        hide: false,
        additive: true,
        clipped: [1],
        by: [0],
      },
    ])
  })

  it('shows the appearance an animation picks, and the default one until then', () => {
    const puppet = {
      vertices: [
        ...quad.map(([position, uvs], id) => ({ id, position, uvs, vertexisland: 1 })),
        ...quad.map(([position, uvs], id) => ({ id: id + 10, position, uvs, vertexisland: 2 })),
      ],
      faces: [
        [0, 1, 2],
        [4, 5, 6],
      ],
      appearancegroups: [
        {
          id: 1,
          name: 'Eyes',
          reference: 1,
          default: 1,
          type: 'mesh',
          appearances: [
            { id: 1, name: 'Open', offset: '0 0', vertexislands: [1] },
            { id: 2, name: 'Closed', offset: '100 0', vertexislands: [2] },
          ],
        },
      ],
    }
    const { model } = compilePuppet(
      source(puppet).replace(
        '"length":2',
        '"length":2,"appearanceselections":[{"group":1,"keys":[{"frame":1,"appearance":2}]}]',
      ),
    )
    const { positions } = model.meshes[0]
    const xs = (from: number) => [0, 3, 6].map((at) => positions[from + at])
    expect(xs(0)).toEqual([-32, 32, 32])
    // Folded up, over the reference instead of where it is on the sheet
    expect(xs(9)).toEqual([-132, -132, -132])
    const [clip] = model.clips ?? []
    expect(clip.morphs).toEqual([{ morph: 0, weights: [0, 1, 1] }])
    const swap = model.morphs?.[0].vertices
    expect([swap?.get(4)?.[0], swap?.get(1)?.[0]]).toEqual([64, -64])
  })
})
