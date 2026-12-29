import { describe, expect, it } from 'vite-plus/test'
import { nextMakerId, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { parseLoose, readOpened } from './maker-import'
import { bindDocument, buildProject } from './maker-project'
import { isJson, merge, type Json, type MakerOriginal } from './maker-source'

// A scene with what Create knows, and next to each of it something it does not
const SCENE: Json = {
  camera: { center: '0 0 0', eye: '0 0 1', up: '0 1 0', paths: ['camera.json'] },
  general: {
    bloom: { user: 'glow', value: true },
    clearcolor: '0.1 0.2 0.3',
    orthogonalprojection: { width: 1920, height: 1080 },
    transparentsorting: true,
  },
  newfeature: { some: ['data'] },
  objects: [
    {
      id: 40,
      name: 'Hero',
      image: 'models/人物.json',
      origin: '960.5 540.25 12',
      scale: '1.5 1.5 3',
      angles: '0 0 0.5',
      size: '800 600',
      castshadow: true,
      ledsource: true,
      color: { user: 'tint', value: '1 0.5 0' },
      visible: { user: { name: 'mode', condition: '2' }, value: false },
      alpha: {
        value: 1,
        animation: {
          c0: [
            {
              frame: 0,
              value: 0,
              back: { enabled: true, x: -1, y: 0.2 },
              front: { enabled: true, x: 1, y: -0.2 },
            },
          ],
          options: { fps: 30, length: 60, mode: 'loop' },
        },
      },
      effects: [
        {
          id: 41,
          file: 'effects/workshop/123/swirl/effect.json',
          name: '',
          passes: [
            { id: 42, constantshadervalues: { swirliness: 3 }, textures: [null, 'masks/a'] },
          ],
          visible: true,
        },
        {
          id: 43,
          file: 'effects/tint/effect.json',
          username: 'My tint',
          passes: [
            { id: 44, combos: { FUTURE: 2 }, constantshadervalues: { alpha: 0.4, novelty: '1 2' } },
          ],
        },
      ],
    },
    { id: 50, name: 'Badge', parent: 40, shape: 'quad', origin: '10 20 0', effects: [{ id: 51 }] },
    { id: 60, name: 'Old', image: 'models/util/solidlayer.json', size: '10 10', origin: '1 2 3' },
    { name: 'No id', particle: 'particles/mine.json', origin: '5 5 0', instanceoverride: null },
  ],
  version: 7,
}
const PROJECT: Json = {
  file: 'scene.json',
  title: 'Dusk',
  type: 'Scene',
  workshopid: '3000000000',
  workshopurl: 'steam://url/CommunityFilePage/3000000000',
  description: 'Mine',
  preview: 'preview.gif',
  general: {
    supportsvideo: true,
    properties: {
      heading: { type: 'group', text: 'Look', order: 1, index: 1 },
      mode: {
        type: 'combo',
        text: 'Mode',
        value: '1',
        order: 2,
        options: [
          { label: 'A', value: '1' },
          { label: 'B', value: '2' },
        ],
      },
      art: { type: 'scenetexture', text: 'Art', value: '', order: 3 },
      glow: { type: 'bool', text: 'Glow', value: true, order: 4, condition: 'mode.value == 1' },
      tint: { type: 'color', text: 'Tint', value: '1 0.5 0', order: 5 },
    },
  },
}

const open = async (scene = SCENE, project = PROJECT) => {
  const document = await readOpened({ scene, project, read: async () => null })
  const original: MakerOriginal = structuredClone({ scene, project, document })
  const write = (edited: MakerDocument, format: 'linux' | 'native' = 'linux') => {
    const { files } = buildProject(edited, undefined, format, original)
    return Object.fromEntries(
      ['scene.json', 'project.json'].map((name) => [
        name.split('.')[0],
        JSON.parse(String(files.find((file) => file.path === name)?.data)),
      ]),
    )
  }
  return { document, original, write }
}
const edit = (document: MakerDocument, id: number, change: (layer: MakerLayer) => unknown) =>
  ({
    ...document,
    layers: document.layers.map((layer) => (layer.id === id ? change(layer) : layer)),
  }) as MakerDocument
const objects = (scene: Json) => scene.objects as Json[]

describe('an opened wallpaper', () => {
  it('saves its scene and settings as they were, but no longer as the Workshop item', async () => {
    const { document, write } = await open()
    for (const format of ['linux', 'native'] as const) {
      const { scene, project } = write(document, format)
      expect(scene).toEqual(SCENE)
      const { workshopid: _id, workshopurl: _url, ...rest } = PROJECT
      expect(project).toEqual(rest)
    }
    expect(document.source).toMatchObject({ title: 'Dusk', workshopId: '3000000000' })
    expect(document.preview).toBe('preview.gif')
  })

  it('writes an edit over the original, keeping what is around it', async () => {
    const { document, write } = await open()
    const { scene } = write(
      edit(document, 40, (layer) => ({
        ...layer,
        origin: [layer.origin[0] + 10, layer.origin[1] + 20],
        rotation: 90,
      })),
    )
    expect(objects(scene)[0]).toEqual({
      ...objects(SCENE)[0],
      // Create counts Y down, and shows neither the depth nor the third angle's sign
      origin: '970.50000 520.25000 12.00000',
      angles: '0.00000 0.00000 -1.57080',
    })
    // The one in it was not moved along, so it is now measured from the hero's new place
    expect(objects(scene)[1]).toEqual({
      ...objects(SCENE)[1],
      origin: '0.00000 40.00000 0.00000',
    })
    expect(objects(scene).slice(2)).toEqual(objects(SCENE).slice(2))
  })

  it('changes a value under a link or animation it can’t show, and keeps that', async () => {
    const { document, write } = await open()
    const { scene } = write(
      edit(document, 40, (layer) => ({ ...layer, color: '0 1 0', alpha: 0.5 })),
    )
    const [hero] = objects(scene)
    expect(hero.color).toEqual({ user: 'tint', value: '0.00000 1.00000 0.00000' })
    expect(hero.alpha).toEqual({ ...(objects(SCENE)[0].alpha as Json), value: 0.5 })
  })

  it('keeps effects it does not know through reordering, edits beside them and undoing', async () => {
    const { document, write } = await open()
    const [custom, tint] = objects(SCENE)[0].effects as Json[]
    const reordered = edit(document, 40, (layer) => {
      if (layer.kind !== 'image') throw new Error('expected a picture')
      const [first, second] = layer.effects
      expect(first).toMatchObject({ file: custom.file, name: 'swirl' })
      expect(second).toMatchObject({ effect: 'tint', name: 'My tint', values: { alpha: 0.4 } })
      return {
        ...layer,
        effects: [
          { ...second, values: { ...second.values, alpha: 0.9 } },
          { ...first, visible: false },
        ],
      }
    })
    const [hero] = objects(write(reordered).scene)
    expect(hero.effects).toEqual([
      {
        ...tint,
        passes: [
          {
            id: 44,
            combos: { FUTURE: 2 },
            constantshadervalues: { alpha: 0.9, novelty: '1 2' },
          },
        ],
      },
      { ...custom, visible: false },
    ])
    expect(write(document).scene).toEqual(SCENE)
  })

  it('takes a copied layer’s data along, and only drops what was removed', async () => {
    const { document, write } = await open()
    const badge = document.layers[1]
    const id = nextMakerId(document)
    expect(id).toBeGreaterThan(60)
    const copied = { ...document, layers: [...document.layers.slice(0, 2), { ...badge, id }] }
    const { scene } = write(copied)
    expect(objects(scene)).toEqual([...objects(SCENE).slice(0, 2), { ...objects(SCENE)[1], id }])
  })

  it('shows a layer it does not know as one that can be hidden and moved', async () => {
    const { document, write } = await open()
    const badge = document.layers[1]
    // In the hero, whose place it is measured from
    expect(badge).toMatchObject({ kind: 'kept', parent: 40, origin: [970.5, 519.75] })
    expect(badge.limits).toEqual([
      'Create can’t edit shape layers. It can be moved, hidden or removed.',
    ])
    const hidden = edit(document, 50, (layer) => ({ ...layer, visible: false, name: 'Sign' }))
    expect(objects(write(hidden).scene)[1]).toEqual({
      ...objects(SCENE)[1],
      name: 'Sign',
      visible: false,
    })
  })

  it('says what can’t be edited, and links what can to its settings', async () => {
    const { document } = await open()
    const [hero] = document.layers
    expect(hero.bindings).toEqual({ visible: { name: 'mode', condition: '2' } })
    expect(hero.limits).toEqual([
      'Color follows the wallpaper’s setting “tint”. That link can’t be changed here.',
      'Opacity is animated in a way that can’t be edited here. It plays as made.',
    ])
    expect(document.source?.limits).toEqual([])
    expect(document.properties.map(({ name }) => name)).toEqual([
      'heading',
      'mode',
      'art',
      'glow',
      'tint',
    ])
    expect(document.scene?.bindings).toEqual({ bloom: 'glow' })
  })

  it('keeps every setting’s place and conditions when one is renamed or removed', async () => {
    const { document, write } = await open()
    const { project } = write({
      ...document,
      title: 'Dusk copy',
      properties: document.properties.flatMap((property) =>
        property.name === 'mode'
          ? []
          : [property.name === 'glow' ? { ...property, text: 'Bloom' } : property],
      ),
    })
    const { mode: _mode, ...rest } = (PROJECT.general as { properties: Json }).properties
    expect(project.title).toBe('Dusk copy')
    expect(project.general.properties).toEqual({
      ...rest,
      glow: { ...(rest.glow as Json), text: 'Bloom' },
    })
  })

  it('plays keyframes it can edit on the timeline, and writes them back untouched', async () => {
    const side = (x: number) => ({ enabled: true, x, y: 0 })
    const key = (frame: number, value: number) => ({
      frame,
      value,
      back: side(-1),
      front: side(1),
      lockangle: true,
    })
    const animation = {
      c0: [key(0, 100), key(30, 200)],
      c1: [key(0, 80)],
      c2: [key(0, 5)],
      options: { fps: 30, length: 60, mode: 'loop', name: 'drift' },
    }
    const object = {
      id: 1,
      name: 'Moving',
      image: 'models/a.json',
      size: '10 10',
      origin: { value: '100 80 5', animation },
    }
    const scene = { ...SCENE, objects: [object] }
    const { document, original, write } = await open(scene)
    const [layer] = document.layers
    if (layer.kind !== 'image') throw new Error('expected a picture')
    expect(layer.limits).toBeUndefined()
    expect(layer.tracks?.['origin.1']).toEqual([
      { frame: 0, value: 1000, incoming: 0.5, outgoing: 0.5 },
    ])
    expect(write(document).scene).toEqual(scene)

    // Half a second in, where the live preview shows the pose
    const live = bindDocument(document, { seconds: 1 }, { original })
    expect(JSON.parse(live.values).default).toMatchObject({
      WPX_1_origin: '200.00000 80.00000 5.00000',
    })

    const later = layer.tracks!['origin.0'].map((item) => ({ ...item, value: item.value + 1 }))
    const edited = edit(document, 1, () => ({
      ...layer,
      tracks: { ...layer.tracks, 'origin.0': later },
    }))
    const [moved] = objects(write(edited).scene)
    expect(moved.origin).toMatchObject({
      value: '100 80 5',
      animation: {
        c0: [
          { frame: 0, value: 101, lockangle: true },
          { frame: 30, value: 201, lockangle: true },
        ],
        options: { name: 'drift' },
      },
    })
  })

  it('keeps what untouched keyframes hold when one is added between them', async () => {
    const side = (x: number) => ({ enabled: true, x, y: 0 })
    const key = (frame: number) => ({
      frame,
      value: frame,
      back: side(-1),
      front: side(1),
      lockangle: true,
    })
    const animation = {
      c0: [key(0), key(30)],
      options: { fps: 30, length: 60, mode: 'loop' },
    }
    const object = { id: 1, name: 'A', image: 'models/a.json', alpha: { value: 1, animation } }
    const { document, write } = await open({ ...SCENE, objects: [object] })
    const [layer] = document.layers
    if (layer.kind !== 'image' || !layer.tracks) throw new Error('expected keyframes')
    const [first, last] = layer.tracks['alpha.0']
    const tracks = { ...layer.tracks, 'alpha.0': [first, { ...first, frame: 15 }, last] }
    const [saved] = objects(write(edit(document, 1, () => ({ ...layer, tracks }))).scene)
    const { c0 } = (saved.alpha as { animation: { c0: Json[] } }).animation
    expect([c0[0], c0[2]]).toEqual(animation.c0)
    expect(c0[1]).toMatchObject({ frame: 15 })
  })

  it('takes an effect’s own data along when it is pasted on another layer', async () => {
    const { document, write } = await open()
    const [hero, , old] = document.layers
    if (hero.kind !== 'image') throw new Error('expected a picture')
    const id = nextMakerId(document)
    const pasted = edit(document, old.id, () => ({
      ...hero,
      id: old.id,
      source: undefined,
      parent: undefined,
      effects: [{ ...hero.effects[0], id }],
    }))
    const [custom] = objects(SCENE)[0].effects as Json[]
    expect(objects(write(pasted).scene)[2].effects).toEqual([{ ...custom, id }])
  })

  it('moves a light with the layer it is in only once', async () => {
    const light = { id: 2, name: 'Lamp', parent: 1, light: 'lpoint', origin: '30 0 9', radius: 5 }
    const scene = { ...SCENE, objects: [{ id: 1, name: 'Group', origin: '100 100 0' }, light] }
    const { document, write } = await open(scene)
    const moved = {
      ...document,
      layers: document.layers.map((layer) => ({
        ...layer,
        origin: [layer.origin[0] + 50, layer.origin[1]] as [number, number],
      })),
    }
    expect(objects(write(moved).scene)).toEqual([
      { ...scene.objects[0], origin: '150.00000 100.00000 0.00000' },
      light,
    ])
  })

  it('opens layers that are inside each other, and settings that aren’t there', async () => {
    const scene = {
      ...SCENE,
      objects: [
        { id: 1, name: 'A', parent: 2, origin: '1 1 0' },
        { id: 2, name: 'B', parent: 1, origin: '1 1 0' },
        { id: 3, name: 'C', parent: 3 },
      ],
    }
    const { document, original, write } = await open(scene, { title: 'Bare', file: 'scene.json' })
    expect(document.layers.map(({ parent }) => parent)).toEqual([undefined, undefined, undefined])
    expect(write(document).scene).toEqual(scene)
    expect(write(document).project).toEqual({ title: 'Bare', file: 'scene.json' })
    expect(() => bindDocument(document, 0, { original })).not.toThrow()
  })

  it('keeps what sits beside a value that goes back to its default', async () => {
    const particle = {
      id: 1,
      name: 'Bird',
      particle: 'particles/bird.json',
      instanceoverride: { size: 0.7, controlpoint2: '1 2 3' },
    }
    const picture = {
      id: 2,
      name: 'Glow',
      image: 'models/a.json',
      effects: [
        {
          id: 3,
          file: 'effects/blur/effect.json',
          passes: [{}, { combos: { KERNEL: 2, VERTICAL: 1 } }],
        },
      ],
    }
    const { document, write } = await open({ ...SCENE, objects: [particle, picture] })
    const reset = {
      ...document,
      layers: document.layers.map((layer) =>
        layer.kind === 'particle'
          ? { ...layer, overrides: undefined }
          : layer.kind === 'image'
            ? { ...layer, effects: layer.effects.map((effect) => ({ ...effect, values: {} })) }
            : layer,
      ),
    }
    const [bird, glow] = objects(write(reset).scene)
    expect(bird.instanceoverride).toEqual({ controlpoint2: '1 2 3' })
    const [{ passes }] = glow.effects as [{ passes: Json[] }]
    expect(passes[1]).toEqual({ combos: { VERTICAL: 1 } })
  })

  it('hides a layer for good though it follows a setting, and links it again when shown', async () => {
    const link = { user: 'glow', value: true }
    const layers = [
      { id: 1, name: 'A', image: 'models/a.json', visible: link },
      { id: 2, name: 'B', shape: 'quad', visible: link },
    ]
    const { document, write } = await open({ ...SCENE, objects: layers })
    const hidden = {
      ...document,
      layers: document.layers.map((layer) => ({ ...layer, visible: false })),
    }
    expect(objects(write(hidden).scene).map(({ visible }) => visible)).toEqual([false, false])
    expect(objects(write(document).scene)).toEqual(layers)
  })

  it('leaves values as they were when the setting they follow is removed', async () => {
    const { document, write } = await open()
    const left = {
      ...document,
      properties: document.properties.filter(({ name }) => name !== 'tint'),
    }
    const { scene, project } = write(left)
    expect(objects(scene)[0].color).toBe('1 0.5 0')
    expect(project.general.properties).not.toHaveProperty('tint')
  })

  it('scales a picture placed by its edge around its middle, as shown', async () => {
    const object = {
      id: 1,
      name: 'Left',
      image: 'models/a.json',
      size: '100 100',
      origin: '500 500 4',
      alignment: 'left',
    }
    const { document, write } = await open({ ...SCENE, objects: [object] })
    expect(document.layers[0].origin).toEqual([550, 580])
    const { scene } = write(edit(document, 1, (layer) => ({ ...layer, scale: [2, 2] })))
    expect(objects(scene)[0]).toMatchObject({
      alignment: 'center',
      origin: '550.00000 500.00000 4.00000',
    })
  })

  it('places what is in a scaled picture placed by its edge where it shows', async () => {
    const picture = {
      id: 1,
      name: 'Left',
      image: 'models/a.json',
      size: '100 100',
      scale: '2 2 1',
      origin: '500 500 0',
      alignment: 'left',
    }
    const child = { id: 2, name: 'Child', image: 'models/a.json', parent: 1, origin: '50 0 0' }
    const { document, write } = await open({ ...SCENE, objects: [picture, child] })
    const [left, inside] = document.layers
    // The picture's middle, and what the editor turns into 500 + 2 × 50
    const [middle] = left.origin
    expect(middle).toBe(600)
    expect(middle + (inside.origin[0] - middle) * 2).toBe(600)
    expect(write(document).scene.objects).toEqual([picture, child])
    // Scaled around its middle at 600, the child's 0 from it stays 0
    const { scene } = write(edit(document, 1, (layer) => ({ ...layer, scale: [4, 4] })))
    expect(objects(scene)).toMatchObject([
      { alignment: 'center', origin: '600.00000 500.00000 0.00000' },
      { origin: '0.00000 0.00000 0.00000' },
    ])
  })

  it('opens a path as one, and keeps its other points’ data when one is moved', async () => {
    const point = (id: number, position: string, mode = 0) => ({ id, position, mode, tension: id })
    const curve = {
      id: 1,
      name: 'Curve',
      origin: '100 100 0',
      pathquality: 2,
      path: {
        closed: false,
        points: [
          point(1, '0 0 0'),
          { ...point(2, '50 40 0', 2), incoming: '-10 0 0', outgoing: '10 5 0' },
        ],
      },
    }
    const { document, write } = await open({ ...SCENE, objects: [curve] })
    const [path] = document.layers
    if (path.kind !== 'path') throw new Error('expected a path')
    expect(path).toMatchObject({ quality: 2, points: [{ mode: 'Auto' }, { position: [50, -40] }] })
    expect(write(document).scene.objects).toEqual([curve])
    const [first, second] = path.points
    const points = [first, { ...second, position: [60, -40] as [number, number] }]
    const [saved] = objects(write(edit(document, 1, () => ({ ...path, points }))).scene)
    expect((saved.path as { points: Json[] }).points).toEqual([
      curve.path.points[0],
      { ...curve.path.points[1], position: '60.00000 40.00000 0.00000' },
    ])
  })

  it('gives a scene that fits the screen a whole size, and a 3D scene none', async () => {
    const sized = async (orthogonalprojection: unknown) => {
      const { document, write } = await open({ ...SCENE, general: { orthogonalprojection } })
      return [document.source, write({ ...document, width: 2560 }).scene.general] as const
    }
    expect(await sized({ auto: true })).toMatchObject([
      { limits: [expect.stringContaining('fits the screen')] },
      { orthogonalprojection: { width: 2560, height: 1080 } },
    ])
    expect(await sized(null)).toMatchObject([{ fixedSize: true }, { orthogonalprojection: null }])
  })

  it('moves a setting’s own data to its new key', async () => {
    const { document, write } = await open()
    const renamed = {
      ...document,
      properties: document.properties.map((property) =>
        property.name === 'glow' ? { ...property, name: 'shine', source: 'glow' } : property,
      ),
    }
    const { glow, ...rest } = (PROJECT.general as { properties: Json }).properties
    expect(write(renamed).project.general.properties).toEqual({ ...rest, shine: glow })
  })

  it('keeps entries that aren’t layers in their place', async () => {
    const scene = { ...SCENE, objects: [null, { id: 1, name: 'A', extra: 1 }] }
    const { document, original, write } = await open(scene)
    expect(write(document).scene).toEqual(scene)
    const renamed = edit(document, 1, (layer) => ({ ...layer, name: 'B' }))
    expect(write(renamed).scene.objects).toEqual([null, { id: 1, name: 'B', extra: 1 }])
    expect(() => bindDocument(document, 0, { original })).not.toThrow()
  })

  it('refuses to save without the original, instead of losing it', async () => {
    const { document } = await open()
    expect(() => buildProject(document)).toThrow('is missing')
  })
})

describe('merge', () => {
  it('returns the original whenever nothing changed, whatever it holds', () => {
    const original = { a: [1, { b: null }], extra: 'x' }
    expect(merge(original, { a: 2 }, { a: 2 })).toBe(original)
  })
  it('keeps what a wrapper holds when its value goes back to the default', () => {
    const script = { value: false, user: 'other', script: 'x' }
    expect(merge(script, { value: false, script: 'x' }, undefined, 'visible')).toEqual({
      value: true,
      user: 'other',
    })
  })
})

it('parses JSON the way Wallpaper Engine does', () => {
  const read = parseLoose('\uFEFF{ "a": "// no, }", /* c */ "b": [1, 2,], // d\n }')
  expect(isJson(read) && read).toEqual({ a: '// no, }', b: [1, 2] })
})
