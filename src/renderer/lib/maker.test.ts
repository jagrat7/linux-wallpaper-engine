import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { params } from '#test/helpers/arbitraries'
import {
  MAKER_EFFECTS,
  MAKER_SCENE_OPTIONS,
  findMakerEffect,
  isMakerPropertyActive,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import {
  MAKER_EFFECT_GROUPS,
  MAKER_PARTICLE_OPTIONS,
  addAnimation,
  addBone,
  addEffectLayer,
  addEffect,
  addGroupLayer,
  addParticleLayer,
  addSolidLayer,
  addTextLayer,
  boxAxes,
  canPaint,
  editedAgo,
  effectNote,
  isAngleProperty,
  isLayerShown,
  layerAt,
  layerKind,
  canHaveBones,
  canvasToPicture,
  layerBox,
  layerDrag,
  moveBone,
  pictureToCanvas,
  removeBone,
  layerParts,
  layerReplacing,
  makerEffectSummary,
  makerPropertyLabel,
  moveLayer,
  partReplacing,
  partTitle,
  pointOnBox,
  particleNote,
  pickSound,
  changeLayer,
  changeUserProperty,
  removeLayer,
  removeUserProperty,
  renameProperty,
  reorderLayers,
  setCaption,
  setLayerGroup,
  showLayerWhen,
  stepLayer,
  toggleCaptionInput,
  searchMakerEffects,
  setSceneValue,
  toggleBinding,
  toggleEffect,
  toggleSceneBinding,
  unzoomPoint,
  zoomBox,
  type PictureLayer,
  directionOnBox,
} from './maker'
import { channels } from './maker-timeline'

type Turn = { tiltX: number; tiltY: number; rotation: number }

const turned = (degreesTurned: number, a: number, b: number) => {
  const angle = (degreesTurned * Math.PI) / 180
  return [a * Math.cos(angle) - b * Math.sin(angle), a * Math.sin(angle) + b * Math.cos(angle)]
}

// Turns a spot about X, then Y, then Z, with Z towards the viewer
const tilted = (turn: Turn, [x, y, z]: number[]) => {
  ;[y, z] = turned(turn.tiltX, y, z)
  ;[z, x] = turned(turn.tiltY, z, x)
  ;[x, y] = turned(turn.rotation, x, y)
  return [x, y, z]
}

const picture = {
  version: 1,
  title: 'Dusk',
  width: 1920,
  height: 1080,
  layers: [
    {
      kind: 'image',
      id: 17,
      name: 'dusk',
      visible: true,
      origin: [960, 540],
      texture: 'dusk',
      size: [1920, 1080],
      scale: [1, 1],
      effects: [],
    },
  ],
  properties: [],
} as const satisfies Parameters<typeof addTextLayer>[0]

const blank = (): MakerDocument => ({
  version: 1,
  title: 'A',
  width: 1920,
  height: 1080,
  layers: [],
  properties: [],
})

describe('reorderLayers', () => {
  it('keeps nested layers of an opened wallpaper where they show when their parent goes', () => {
    const base = blank()
    const layer = (id: number, x: number, more: object) =>
      ({ id, name: String(id), visible: true, origin: [x, 100], ...more }) as MakerLayer
    const picture = { kind: 'image', model: 'models/a.json', size: [100, 100], effects: [] }
    const document: MakerDocument = {
      ...base,
      source: { title: 'A', lastId: 4, properties: ['gal'], limits: [] },
      layers: [
        layer(1, 500, { kind: 'group', scale: [2, 2] }),
        layer(2, 600, { ...picture, parent: 1, scale: [1, 1] }),
        layer(3, 650, { ...picture, parent: 2, scale: [1, 1] }),
        layer(4, -500, { ...picture, scale: [1, 1] }),
      ],
    }
    const box = (current: MakerDocument, id: number) => {
      const found = current.layers.find((item) => item.id === id)
      if (!found) throw new Error('gone')
      const { left, top, width, height } = layerBox(found, current)
      return { left, top, width, height }
    }
    const without = removeLayer(document, 1)
    for (const id of [2, 3]) expect(box(without, id)).toEqual(box(document, id))
    // And one outside the canvas is not pulled in by a nudge
    expect(moveLayer(document, 4, [-499, 100]).layers[3].origin).toEqual([-499, 100])
  })

  it('removes a web page’s setting, and never takes the key of one it only keeps', () => {
    const page: MakerDocument = {
      ...blank(),
      media: { kind: 'web', file: 'index.html' },
      source: { title: 'A', lastId: 0, properties: ['a', 'gal'], limits: [] },
      properties: [{ name: 'a', text: 'A', type: 'bool', value: '1' }],
    }
    expect(removeUserProperty(page, 'a').properties).toEqual([])
    expect(renameProperty(page, 'a', 'gal')).toEqual(page)
    const renamed = renameProperty(page, 'a', 'b')
    expect(renamed.properties[0]).toMatchObject({ name: 'b', source: 'a' })
    expect(renameProperty(renamed, 'b', 'a').properties).toEqual(page.properties)
  })

  it('takes the layer list order, top first, and stores it bottom first as scene.json draws', () => {
    const document = addParticleLayer(addTextLayer(structuredClone(picture)))
    const [image, text, particle] = document.layers.map((layer) => String(layer.id))
    // The list shows particle, text, image; the user drags the picture to the top
    const reordered = reorderLayers(document, [image, particle, text])
    expect(reordered.layers.map((layer) => String(layer.id))).toEqual([text, particle, image])
  })
})

describe('removing a layer', () => {
  it('hands its place to the layer under it, or over it when it was lowest', () => {
    const document = addParticleLayer(addTextLayer(structuredClone(picture)))
    const [image, text, particle] = document.layers
    expect(layerReplacing(document, particle?.id ?? 0)).toBe(text)
    expect(layerReplacing(document, text?.id ?? 0)).toBe(image)
    expect(layerReplacing(document, image?.id ?? 0)).toBe(text)
    expect(layerReplacing(structuredClone(picture), 17)).toBeUndefined()
  })
})

describe('rows under a layer', () => {
  const [first, second] = MAKER_EFFECTS
  const withEffects = addEffect(
    addEffect(structuredClone(picture), 17, first?.id ?? ''),
    17,
    second?.id ?? '',
  )
  const image = withEffects.layers[0]
  const ids = image?.kind === 'image' ? image.effects.map(({ id }) => id) : []

  it('lists a picture’s effects in the order they apply', () => {
    expect(image && layerParts(image)).toEqual(['settings', ...ids])
    expect(image && partTitle(image, 'settings')).toBe('Look')
  })

  it('lists a caption’s own settings', () => {
    const caption = addTextLayer(structuredClone(picture)).layers.at(-1)
    expect(caption && layerParts(caption)).toEqual(['settings'])
    expect(caption && partTitle(caption, 'settings')).toBe('Caption')
  })

  it('names an effect row after its effect', () => {
    expect(image && partTitle(image, ids[0] ?? 0)).toBe(first?.name)
  })

  it('picks the effect under a removed one, else the one over it, else none', () => {
    expect(image && partReplacing(image, ids[0] ?? 0)).toBe(ids[1])
    expect(image && partReplacing(image, ids[1] ?? 0)).toBe(ids[0])
    const single = addEffect(structuredClone(picture), 17, first?.id ?? '').layers[0]
    const only = single?.kind === 'image' ? single.effects[0]?.id : undefined
    expect(single && partReplacing(single, only ?? 0)).toBeNull()
  })

  it('hides and shows an effect', () => {
    const hidden = toggleEffect(withEffects, 17, ids[0] ?? 0).layers[0]
    expect(hidden?.kind === 'image' && hidden.effects[0]?.visible).toBe(false)
  })
})

describe('what the editor offers', () => {
  it('offers every shipped effect, now that the renderer draws them all', () => {
    const offered = MAKER_EFFECT_GROUPS.flatMap(({ effects }) => effects.map(({ id }) => id))
    expect(offered.toSorted()).toEqual(MAKER_EFFECTS.map(({ id }) => id).toSorted())
    const reflection = MAKER_EFFECTS.find(({ id }) => id === 'reflection')
    expect(reflection && makerEffectSummary(reflection)).toBe(
      'Adds a reflection effect to the image. Uses a painted mask to define where the reflection should appear.',
    )
    expect(MAKER_PARTICLE_OPTIONS.every(({ support }) => support !== 'broken')).toBe(true)
  })

  it('starts particles on a preset the preview shows at once, and warns about slow ones', () => {
    const particle = addParticleLayer(structuredClone(picture)).layers.at(-1)
    const preset = particle?.kind === 'particle' ? particle.preset : ''
    expect(preset).toBe('snow-2')
    expect(particleNote(preset)).toBeUndefined()
    expect(particleNote('snow-0')).toMatch(/while/)
  })

  it('keeps asking for the texture an effect needs until that one is picked', () => {
    expect(effectNote('blend', true, { values: {} })).toMatch(/blend texture/)
    expect(effectNote('blend', true, { values: { texture_7: 'mask' } })).toMatch(/blend texture/)
    expect(effectNote('blend', true, { values: { texture_1: 'clouds' } })).toBeUndefined()
    expect(effectNote('skew', true, { values: { amount: 1 } })).toBeUndefined()
  })

  it('paints over a picture and never a caption, whose notes ask only to pick', () => {
    const [image, caption] = addTextLayer(structuredClone(picture)).layers
    const painting = /paint|make/i
    const notes = (layer: MakerLayer) =>
      MAKER_EFFECTS.flatMap(({ id }) => effectNote(id, canPaint(layer)) ?? [])

    expect(notes(image).filter((note) => painting.test(note))).not.toEqual([])
    expect(notes(caption).filter((note) => painting.test(note))).toEqual([])
    expect(notes(caption)).toHaveLength(notes(image).length)
    expect(effectNote('fire', canPaint(caption))).toBe('Pick a flow map to place the fire')
  })

  it("names an area's points as its corners, and a line's as its ends", () => {
    expect(label('perspective', 'point0')).toBe('Top left')
    expect(label('perspective', 'point2')).toBe('Bottom right')
    expect(label('swing', 'point1')).toBe('End')
    expect(label('swing', 'speed')).toBe('Speed')
  })
})

const label = (effect: string, key: string) => {
  const definition = findMakerEffect(effect)
  const property = definition?.properties.find((candidate) => candidate.key === key)
  return definition && property && makerPropertyLabel(definition, property)
}

const ids = (query: string) => searchMakerEffects(query).map(({ id }) => id)

describe('finding an effect', () => {
  it('offers everything for an empty query', () => {
    expect(ids('  ')).toEqual(
      MAKER_EFFECT_GROUPS.flatMap(({ effects }) => effects.map(({ id }) => id)),
    )
  })

  it('matches names, descriptions and groups, every word, ignoring case', () => {
    expect(ids('RIPPLE')).toEqual(expect.arrayContaining(['waterripple', 'cursorripple']))
    expect(ids('water ripple')).toEqual(['waterripple'])
    expect(ids('nothing like this')).toEqual([])
  })

  it('puts the effect named by the search first, across groups', () => {
    expect(ids('perspective')[0]).toBe('perspective')
    expect(ids('blu')[0]).toBe('blur')
    // Shine starts with the query; Light Shafts, in an earlier group, only holds it
    const found = ids('sh')
    expect(found.indexOf('shine')).toBeLessThan(found.indexOf('lightshafts'))
  })

  it('reads descriptions as plain text', () => {
    const parallax = MAKER_EFFECTS.find(({ id }) => id === 'depthparallax')
    expect(parallax?.description).toMatch(/<b>/)
    expect(parallax && makerEffectSummary(parallax)).not.toMatch(/[<>]/)
  })
})

describe('layers on the canvas', () => {
  it('starts a caption big enough to read at preview size', () => {
    const text = addTextLayer(structuredClone(picture)).layers.at(-1)
    expect(text?.kind === 'text' && text.pointSize).toBe(29)
  })

  it('frames a caption where its alignment, limits and background draw it', () => {
    const document = addTextLayer(structuredClone(picture))
    const caption = document.layers.at(-1)
    if (caption?.kind !== 'text') throw new Error('No caption was added')
    // 24 points are 100 pixels, so a character is about 60 wide and a row 132 tall
    const box = (layer: Partial<Extract<MakerLayer, { kind: 'text' }>>) =>
      layerBox({ ...caption, pointSize: 24, origin: [900, 500], ...layer }, document)
    expect(box({ text: 'two\nrows', horizontalAlign: 'left', verticalAlign: 'top' })).toEqual({
      left: 900,
      top: 500,
      width: 240,
      height: 264,
    })
    expect(box({ text: 'one two three', maxWidth: 420, horizontalAlign: 'right' })).toEqual({
      left: 900 - 420,
      top: 500 - 132,
      width: 420,
      height: 264,
    })
    expect(box({ text: 'one two three', maxWidth: 440, justify: true }).width).toBe(440)
    expect(box({ text: 'a\nb', maxWidth: 440, justify: true }).width).toBe(60)
    expect(box({ text: 'two\nrows', spacing: [40, 18] })).toEqual({
      left: 900 - 200,
      top: 500 - 150,
      width: 400,
      height: 300,
    })
    expect(box({ text: 'abcdefgh', maxWidth: 180, maxRows: 2, background: '0 0 0' })).toEqual({
      left: 900 - 90 - 32,
      top: 500 - 132 - 32,
      width: 180 + 64,
      height: 264 + 64,
    })
  })

  it('places a picture by its centre, as a box from the top left', () => {
    const moved = moveLayer(structuredClone(picture), 17, [500, 300])
    const layer = moved.layers[0]
    expect(layer && layerBox(layer, moved)).toEqual({
      left: 500 - 960,
      top: 300 - 540,
      width: 1920,
      height: 1080,
    })
  })

  it('finds a point and a direction along the axes of a turned picture, from its middle', () => {
    const [layer] = picture.layers
    const quarter = { ...layer, origin: [500, 300], rotation: 90 } satisfies MakerLayer
    const box = layerBox(quarter, { ...picture, layers: [quarter], properties: [] })
    // Turned a quarter clockwise, the picture's right is down on the canvas
    const [along, across] = pointOnBox(box, structuredClone(picture), 500, 400)
    expect(along).toBeCloseTo(100)
    expect(across).toBeCloseTo(0)
    expect(directionOnBox(box, -90)).toBeCloseTo(0)
  })

  it('turns a caption about its origin, not its middle', () => {
    const caption = addTextLayer(structuredClone(picture)).layers.at(-1)
    if (caption?.kind !== 'text') throw new Error('no caption')
    const document = structuredClone(picture)
    const flat = layerBox({ ...caption, origin: [500, 300], horizontalAlign: 'left' }, document)
    const box = layerBox(
      { ...caption, origin: [500, 300], horizontalAlign: 'left', rotation: 90 },
      document,
    )
    // It starts at its origin and runs down the canvas
    expect(box.left + box.width / 2).toBeCloseTo(500)
    expect(box.top + box.height / 2).toBeCloseTo(300 + flat.width / 2)
  })

  it('finds a point on a tilted picture, whose far side is squeezed on the canvas', () => {
    const [layer] = picture.layers
    const leaning = { ...layer, tiltY: 60 } satisfies MakerLayer
    const document = { ...structuredClone(picture), layers: [leaning] }
    const [along, across] = pointOnBox(layerBox(leaning, document), document, 960 + 100, 540 + 50)
    expect(along).toBeCloseTo(200)
    expect(across).toBeCloseTo(50)
  })

  it('places a picture in a turned, scaled composition where the renderer draws it', () => {
    const child: PictureLayer = {
      ...structuredClone(picture.layers[0]),
      parent: 30,
      origin: [800, 450],
      rotation: 10,
    }
    const composition: PictureLayer = {
      ...structuredClone(picture.layers[0]),
      id: 30,
      texture: undefined,
      origin: [700, 450],
      scale: [0.5, 0.5],
      rotation: 90,
    }
    const document: MakerDocument = { ...picture, layers: [child, composition], properties: [] }
    const box = layerBox(child, document)
    expect(box).toMatchObject({ width: 960, height: 540 })
    // 100 to its right, at half size and a quarter turn, is 50 under it
    const middle = pointOnBox(box, document, 700, 500)
    expect(middle.map((value) => Math.round(value) + 0)).toEqual([0, 0])
    expect(directionOnBox(box, -100)).toBeCloseTo(0)
  })

  it('keeps a moved layer on the canvas, in whole pixels', () => {
    expect(moveLayer(structuredClone(picture), 17, [-40, 2000.6]).layers[0]?.origin).toEqual([
      0, 1080,
    ])
  })

  it('keeps the exact centre and an untouched axis on an odd-sized canvas', () => {
    const odd = {
      ...structuredClone(picture),
      width: 1001,
      layers: [{ ...structuredClone(picture.layers[0]), origin: [300, 540] as [number, number] }],
    }
    expect(moveLayer(odd, 17, [500.5, 540]).layers[0]?.origin).toEqual([500.5, 540])
    const centred = moveLayer(odd, 17, [500.5, 540])
    expect(moveLayer(centred, 17, [500.5, 700]).layers[0]?.origin).toEqual([500.5, 700])
  })

  it('leaves the document as it was when a move changes nothing', () => {
    const document = structuredClone(picture)
    // A nudge against the left edge, and a layer that is gone
    const atEdge = moveLayer(document, 17, [0, 540])
    expect(moveLayer(atEdge, 17, [-10, 540])).toBe(atEdge)
    expect(moveLayer(document, 99, [10, 10])).toBe(document)
  })

  it('picks the top visible layer under a point', () => {
    const document = addTextLayer(structuredClone(picture))
    const text = document.layers.at(-1)
    // The caption sits in the middle; a corner only has the picture
    expect(layerAt(document, 960, 540)?.id).toBe(text?.id)
    expect(layerAt(document, 10, 10)?.id).toBe(17)
    const hidden = {
      ...document,
      layers: document.layers.map((layer) => ({ ...layer, visible: layer.id === 17 })),
    }
    expect(layerAt(hidden, 960, 540)?.id).toBe(17)
  })

  it('passes over a layer the picked dropdown choice hides, as the preview does', () => {
    const document = addTextLayer(structuredClone(picture))
    const text = document.layers.at(-1)?.id ?? 0
    // The caption gets the dropdown's first choice, which it starts on
    const shown = showLayerWhen(document, text, {})
    expect(layerAt(shown, 960, 540)?.id).toBe(text)
    const other = showLayerWhen(shown, 17, { name: 'choice' })
    const hidden = changeUserProperty(other, 'choice', (property) => ({ ...property, value: '2' }))
    expect(isLayerShown(hidden, hidden.layers[1])).toBe(false)
    expect(layerAt(hidden, 960, 540)?.id).toBe(17)
  })

  it('picks a rotated picture inside its outline', () => {
    const document = {
      ...structuredClone(picture),
      layers: [{ ...picture.layers[0], size: [120, 40] as [number, number], rotation: 45 }],
    }
    expect(layerAt(document, 995, 575)?.id).toBe(17)
    expect(layerAt(document, 995, 505)).toBeNull()
  })

  const degrees = fc.integer({ min: -180, max: 180 })
  const angles = fc.record({ tiltX: degrees, tiltY: degrees, rotation: degrees })
  // A 120 x 40 solid in a turned group, and where a spot of it shows on the canvas
  const member = (group: Turn, own: Turn & { perspective: boolean }, origin: [number, number]) => {
    const document = setLayerGroup(addSolidLayer(addGroupLayer(structuredClone(picture))), 19, 18)
    const at: [number, number] = [860, 600]
    const layers = document.layers.map((layer) =>
      layer.id === 18
        ? { ...layer, ...group, origin: at }
        : layer.id === 19
          ? { ...layer, ...own, origin, size: [120, 40] as [number, number] }
          : layer,
    )
    const shows = (from: readonly number[], across: number, down: number) => {
      const spot = tilted(own, [across, down, 0])
      const [x, y, z] = tilted(group, [
        from[0] - at[0] + spot[0],
        from[1] - at[1] + spot[1],
        spot[2],
      ])
      const nearer = own.perspective ? 540 / (540 - z) : 1
      const point: [number, number] = [
        960 + (at[0] + x - 960) * nearer,
        540 + (at[1] + y - 540) * nearer,
      ]
      return { point, behind: z > 500 }
    }
    // How squarely a plane with these turns faces the viewer
    const facing = Math.abs(tilted(group, tilted(own, [0, 0, 1]))[2])
    return { document: { ...document, layers } as MakerDocument, shows, facing }
  }

  it('picks a layer in a turned group where the renderer draws it, and nowhere past its sides', () => {
    const share = fc.double({ min: -1.5, max: 1.5, noNaN: true })
    fc.assert(
      fc.property(angles, angles, fc.boolean(), share, share, (group, own, perspective, u, v) => {
        const { document, shows, facing } = member(group, { ...own, perspective }, [980, 500])
        const { point, behind } = shows([980, 500], u * 60, v * 20)
        fc.pre(facing > 0.1 && !behind)
        fc.pre([u, v].every((side) => Math.abs(Math.abs(side) - 1) > 0.01))
        const inside = Math.abs(u) < 1 && Math.abs(v) < 1
        expect(layerAt(document, ...point)?.id === 19).toBe(inside)
      }),
      params(300),
    )
  })

  it('keeps the grabbed spot of a layer in a turned group under the pointer', () => {
    const across = fc.integer({ min: -50, max: 50 })
    const down = fc.integer({ min: -15, max: 15 })
    // Far enough that the layer's own place leaves the canvas
    const move = fc.integer({ min: -1500, max: 1500 })
    fc.assert(
      fc.property(
        fc.tuple(angles, angles, fc.boolean()),
        fc.tuple(across, down),
        fc.tuple(move, move),
        ([group, own, perspective], spot, [dx, dy]) => {
          const { document, shows, facing } = member(group, { ...own, perspective }, [900, 560])
          const layer = document.layers.find(({ id }) => id === 19)!
          const before = shows([900, 560], ...spot)
          const after = shows([900 + dx, 560 + dy], ...spot)
          fc.pre(facing > 0.1 && Math.abs(tilted(group, [0, 0, 1])[2]) > 0.1)
          fc.pre(!before.behind && !after.behind)
          const target = layerDrag(layer, document, before.point)(...after.point)!
          const moved = moveLayer(document, 19, target).layers.find(({ id }) => id === 19)
          expect(moved?.origin).toEqual([900 + dx, 560 + dy])
        },
      ),
      params(300),
    )
  })

  it('steps a layer in a turned group across the canvas, not along the group', () => {
    const turn = { rotation: 180, tiltX: 0, tiltY: 0 }
    const flat = { rotation: 0, tiltX: 0, tiltY: 0, perspective: false }
    const { document } = member(turn, flat, [900, 560])
    const before = layerBox(document.layers.at(-2)!, document)
    const layer = document.layers.find(({ id }) => id === 19)!
    const moved = moveLayer(document, 19, stepLayer(layer, document, 10, 0))
    const after = layerBox(
      moved.layers.find(({ id }) => id === 19)!,
      moved,
    )
    expect(after.left - before.left).toBeCloseTo(10)
    expect(after.top - before.top).toBeCloseTo(0)
  })

  it('keeps a layer’s place and turn when it leaves, joins or outlives a turned group', () => {
    const place = (document: MakerDocument) => {
      const box = layerBox(
        document.layers.find(({ id }) => id === 19)!,
        document,
      )
      return {
        at: [box.left + box.width / 2, box.top + box.height / 2],
        sides: boxAxes(box).flat(),
      }
    }
    fc.assert(
      fc.property(angles, angles, (group, own) => {
        const { document } = member(group, { ...own, perspective: false }, [900, 560])
        fc.pre(Math.abs(tilted(group, [0, 0, 1])[2]) > 0.1)
        const before = place(document)
        const out = setLayerGroup(document, 19, undefined)
        for (const next of [out, setLayerGroup(out, 19, 18), removeLayer(document, 18)]) {
          const after = place(next)
          // Places are whole pixels, which a turned group shows up to a pixel off
          after.at.forEach((value, axis) =>
            expect(Math.abs(value - before.at[axis])).toBeLessThan(2),
          )
          after.sides.forEach((value, index) => expect(value).toBeCloseTo(before.sides[index], 3))
        }
      }),
      params(300),
    )
  })

  it('shows a particle preset’s own projection until the layer sets one', () => {
    const document = structuredClone(picture)
    const leaves: MakerLayer = {
      kind: 'particle',
      id: 20,
      name: 'Leaves',
      visible: true,
      origin: [960, 540],
      preset: 'leaves-0',
    }
    expect(layerBox(leaves, document).perspective).toBe(true)
    expect(layerBox({ ...leaves, perspective: false }, document).perspective).toBeUndefined()
    expect(layerBox({ ...leaves, preset: 'ember-0' }, document).perspective).toBeUndefined()
  })

  it('picks a tilted picture where the renderer draws it, flat or in perspective', () => {
    const share = fc.double({ min: -1.5, max: 1.5, noNaN: true })
    fc.assert(
      fc.property(
        fc.record({ tiltX: degrees, tiltY: degrees, rotation: degrees, perspective: fc.boolean() }),
        fc.tuple(fc.integer({ min: 0, max: 1920 }), fc.integer({ min: 0, max: 1080 })),
        fc.integer({ min: 20, max: 150 }),
        share,
        share,
        (turn, origin, fov, across, down) => {
          const [x, y, z] = tilted(turn, [across * 60, down * 20, 0])
          const facing =
            Math.cos((turn.tiltX * Math.PI) / 180) * Math.cos((turn.tiltY * Math.PI) / 180)
          const camera = 540 / Math.tan((fov * Math.PI) / 360)
          const nearer = turn.perspective ? camera / (camera - z) : 1
          const point = [
            960 + (origin[0] + x - 960) * nearer,
            540 + (origin[1] + y - 540) * nearer,
          ] as const
          // Edge-on the picture is a line, and its very edge may round either way
          fc.pre(Math.abs(facing) > 0.1 && camera - z > 1)
          fc.pre([across, down].every((side) => Math.abs(Math.abs(side) - 1) > 0.01))
          const document = {
            ...structuredClone(picture),
            layers: [
              { ...picture.layers[0], ...turn, origin, size: [120, 40] as [number, number] },
            ],
            scene: { values: { perspectiveoverridefov: fov } },
          }
          const inside = Math.abs(across) < 1 && Math.abs(down) < 1
          expect(layerAt(document, ...point)?.id).toBe(inside ? 17 : undefined)
        },
      ),
      params(300),
    )
  })
})

describe('effect values', () => {
  it('shows directions and turning sliders in degrees, and leaves other sliders alone', () => {
    const angles = MAKER_EFFECTS.flatMap((effect) =>
      effect.properties.filter(isAngleProperty).map((property) => `${effect.id}.${property.key}`),
    )
    expect(angles).toContain('cloudmotion.ui_editor_properties_direction')
    expect(angles).toContain('spin.angle')
    // The light shafts' start and end angles are a 0 to 1 share, not radians
    expect(angles).not.toContain('lightshafts.rayzstartangle')
    expect(angles.some((key) => key.endsWith('.speed'))).toBe(false)
  })

  it('shows texture-gated properties only when the texture is set, and honours >= combo bounds', () => {
    const iris = findMakerEffect('iris')
    const eyeColor = iris?.properties.find(({ key }) => key === 'color')
    if (!iris || !eyeColor) throw new Error('iris is missing color')
    expect(isMakerPropertyActive({ values: { BACKGROUND: true } }, iris, eyeColor)).toBe(false)
    expect(
      isMakerPropertyActive({ values: { BACKGROUND: true, texture_1: 'mask' } }, iris, eyeColor),
    ).toBe(true)

    const blend = findMakerEffect('blend')
    const secondTex = blend?.properties.find(({ key }) => key === 'texture_2')
    if (!blend || !secondTex) throw new Error('blend is missing texture_2')
    expect(isMakerPropertyActive({ values: {} }, blend, secondTex)).toBe(false)
    expect(isMakerPropertyActive({ values: { NUMBLENDTEXTURES: 2 } }, blend, secondTex)).toBe(true)
    expect(isMakerPropertyActive({ values: { NUMBLENDTEXTURES: 4 } }, blend, secondTex)).toBe(true)
  })
})

describe('wallpaper settings', () => {
  it('renames a setting, and taking it out unbinds the effect that drove it', () => {
    const withBlur = addEffect(structuredClone(picture), 17, 'blur')
    const layer = withBlur.layers[0]
    const instance = layer?.kind === 'image' ? layer.effects[0] : undefined
    const property = findMakerEffect('blur')?.properties.find(
      (candidate) => candidate.control === 'slider',
    )
    if (!instance || !property) throw new Error('blur has no slider')
    const bound = toggleBinding(withBlur, 17, instance, property)
    const name = bound.properties[0]?.name ?? ''
    const renamed = changeUserProperty(bound, name, (edit) => ({ ...edit, text: 'Softness' }))
    expect(renamed.properties[0]?.text).toBe('Softness')

    const removed = removeUserProperty(bound, name)
    const after = removed.layers[0]
    expect(removed.properties).toEqual([])
    expect(after?.kind === 'image' && after.effects[0]?.bindings).toEqual({})
  })
})

describe('groups', () => {
  // Bottom first: the picture, a caption, then an empty group
  const document = addGroupLayer(addTextLayer(structuredClone(picture)))
  const [image, text, group] = document.layers.map(({ id }) => id)
  const grouped = setLayerGroup(document, image, group)
  const order = (current: typeof document) => current.layers.map(({ id }) => id)

  it('keeps a group’s layers right under it, wherever they are dragged', () => {
    expect(order(grouped)).toEqual([text, image, group])
    // The list is top first; dragging the picture to the top puts it back under its group
    expect(order(reorderLayers(grouped, [image, group, text].map(String)))).toEqual([
      text,
      image,
      group,
    ])
    expect(order(reorderLayers(grouped, [text, group, image].map(String)))).toEqual([
      image,
      group,
      text,
    ])
  })

  it('moves a group’s layers with it, and lets them go when it is removed', () => {
    const moved = moveLayer(grouped, group, [1060, 640])
    expect(moved.layers.find(({ id }) => id === image)?.origin).toEqual([1060, 640])
    expect(moved.layers.find(({ id }) => id === text)?.origin).toEqual([960, 540])
    const freed = removeLayer(moved, group).layers.find(({ id }) => id === image)
    expect(freed?.kind === 'image' && freed.parent).toBeUndefined()
  })

  it('finds a group on the canvas by its centre only while it is picked', () => {
    const picked = grouped.layers.find(({ id }) => id === group)
    expect(layerAt(grouped, 960, 540)?.id).toBe(image)
    expect(layerAt(grouped, 960, 540, picked)?.id).toBe(group)
    expect(layerAt(grouped, 10, 10, picked)?.id).toBe(image)
  })

  it('lets a composition layer hold layers and move them, as a group does', () => {
    const composed = addEffectLayer(structuredClone(picture), 'composition')
    const [member, composition] = composed.layers.map(({ id }) => id)
    const held = setLayerGroup(composed, member, composition)
    const moved = moveLayer(held, composition, [1060, 640])
    expect(moved.layers.find(({ id }) => id === member)?.origin).toEqual([1060, 640])
    expect(layerAt(moved, 1060, 640)?.id).toBe(composition)
  })

  it('hides a group’s layers on the canvas while the group is hidden, as the preview does', () => {
    const member = grouped.layers.find(({ id }) => id === image)
    if (!member) throw new Error('the picture is missing')
    expect(isLayerShown(grouped, member)).toBe(true)
    const hidden = changeLayer(grouped, group, (layer) => ({ ...layer, visible: false }))
    expect(isLayerShown(hidden, member)).toBe(false)
    expect(layerAt(hidden, 10, 10)).toBeNull()
  })
})

describe('puppet animations', () => {
  it('adds one not playing yet, over the others, with an id nothing else has', () => {
    const [image] = structuredClone(picture).layers
    const clips = [
      { id: 7, name: 'Sway' },
      { id: 9, name: 'Nod' },
    ]
    const puppet = { model: 'models/fox.mdl', clips, animations: [] }
    let document: MakerDocument = {
      ...structuredClone(picture),
      layers: [{ ...image, puppet }],
    }
    for (let added = 0; added < 3; added++) document = addAnimation(document, image.id)
    const [layer] = document.layers
    const playing = layer.kind === 'image' ? (layer.puppet?.animations ?? []) : []
    expect(playing.map(({ clip }) => clip)).toEqual([7, 9, 7])
    expect(playing.map(({ additive }) => additive)).toEqual([false, true, true])
    expect(new Set([image.id, ...playing.map(({ id }) => id)]).size).toBe(4)
  })
})

describe('bones on a picture', () => {
  const [image] = picture.layers
  const bonesOf = (document: MakerDocument) => {
    const layer = document.layers.find(({ id }) => id === image.id)
    return layer?.kind === 'image' ? (layer.skeleton?.bones ?? []) : []
  }

  it('finds a point of a scaled, turned picture again from the canvas', () => {
    if (image.kind !== 'image') throw new Error('expected the picture')
    const turned: MakerLayer & { kind: 'image' } = {
      ...image,
      origin: [500, 300],
      size: [200, 100],
      scale: [2, 2],
      rotation: 90,
    }
    expect(canHaveBones(turned)).toBe(true)
    // Its right end points down
    const document = { ...structuredClone(picture), layers: [turned] }
    expect(pictureToCanvas(document, turned, [200, 50]).map(Math.round)).toEqual([500, 500])
    expect(canvasToPicture(document, turned, [500, 500])).toEqual([200, 50])
    expect(canvasToPicture(document, turned, [500, 9000])).toEqual([200, 50])
    // Tilted away through the camera too
    const leaning = { ...turned, tiltX: 40, tiltY: -30, perspective: true }
    for (const point of [
      [0, 0],
      [200, 0],
      [150, 80],
    ] as const) {
      expect(canvasToPicture(document, leaning, pictureToCanvas(document, leaning, point))).toEqual(
        point,
      )
    }
  })

  it('hangs a bone on the one that ends where it starts, and keeps them joined', () => {
    let document = addBone(structuredClone(picture), image.id, [10, 10], [110, 10])
    document = addBone(document, image.id, [115, 12], [115, 112])
    expect(bonesOf(document)).toMatchObject([
      { id: 1, joint: [10, 10], tip: [110, 10] },
      { id: 2, parent: 1, joint: [110, 10], tip: [115, 112] },
    ])
    document = moveBone(document, image.id, 1, 'tip', [100, 40])
    expect(bonesOf(document).map(({ joint, tip }) => [joint, tip])).toEqual([
      [
        [10, 10],
        [100, 40],
      ],
      [
        [100, 40],
        [115, 112],
      ],
    ])
    document = removeBone(document, image.id, 1)
    expect(bonesOf(document)).toMatchObject([{ id: 2, joint: [100, 40] }])
    expect(bonesOf(document)[0].parent).toBeUndefined()
    // Without any left it is a plain picture again
    expect(removeBone(document, image.id, 2).layers[0]).not.toHaveProperty('skeleton.bones')
  })
})

describe('3D models on the canvas', () => {
  it('boxes a model the way it is turned', () => {
    const [image] = structuredClone(picture).layers
    const box = (rotation: [number, number, number]) => {
      const { left, top, width, height } = layerBox(
        {
          id: image.id,
          name: 'Crate',
          visible: true,
          kind: 'model',
          model: 'models/crate.mdl',
          origin: [500, 400],
          extent: 4,
          // Four wide, two high and one deep, standing on its place
          bounds: [-2, 0, -0.5, 2, 2, 0.5],
          size: 400,
          rotation,
        },
        picture,
      )
      return [left, top, width, height].map(Math.round)
    }
    expect(box([0, 0, 0])).toEqual([300, 200, 400, 200])
    // A quarter turn clockwise lays it down to the right
    expect(box([0, 0, 90])).toEqual([500, 200, 200, 400])
    // Seen from its side it is as wide as it is deep
    expect(box([0, 90, 0])).toEqual([450, 200, 100, 200])
    expect(box([90, 0, 0])).toEqual([300, 350, 400, 100])
  })
})

describe('dropdowns and text boxes', () => {
  it('shows layers for choices of a dropdown, and drops choices no layer uses', () => {
    const document = addParticleLayer(addTextLayer(structuredClone(picture)))
    const [image, text, particle] = document.layers.map(({ id }) => id)
    const picked = showLayerWhen(document, image, {})
    expect(picked.properties).toEqual([
      {
        name: 'choice',
        text: 'Choice',
        type: 'combo',
        value: '1',
        options: [{ label: 'dusk', value: '1' }],
      },
    ])
    const both = showLayerWhen(picked, text, { name: 'choice' })
    expect(both.properties[0]?.options).toEqual([
      { label: 'dusk', value: '1' },
      { label: 'Caption', value: '2' },
    ])
    const shared = showLayerWhen(both, particle, { name: 'choice', condition: '2' })
    expect(shared.layers[2]?.bindings?.visible).toEqual({ name: 'choice', condition: '2' })

    // The picture shown always, its choice goes and the dropdown starts on the one left
    const always = showLayerWhen(shared, image)
    expect(always.properties[0]).toMatchObject({ value: '2', options: [{ value: '2' }] })
    expect(removeLayer(removeLayer(always, text), particle).properties).toEqual([])
  })

  it('lets a caption be typed in the settings, and keeps the text box in step', () => {
    const document = addTextLayer(structuredClone(picture))
    const id = document.layers[1]?.id ?? 0
    const exposed = toggleCaptionInput(document, id)
    expect(exposed.properties).toEqual([
      { name: 'caption', text: 'Caption', type: 'textinput', value: 'Caption' },
    ])
    expect(setCaption(exposed, id, 'Hello there').properties[0]?.value).toBe('Hello there')
    expect(toggleCaptionInput(exposed, id).properties).toEqual([])
  })
})

const sceneOption = (key: string) => {
  const option = MAKER_SCENE_OPTIONS.find((candidate) => candidate.key === key)
  if (!option) throw new Error(`no scene option ${key}`)
  return option
}

describe('scene options', () => {
  it('keeps only changed options, and a value back at its default drops out', () => {
    const bloom = sceneOption('bloom')
    const on = setSceneValue(structuredClone(picture), bloom, true)
    expect(on.scene?.values).toEqual({ bloom: true })
    expect(setSceneValue(on, bloom, false).scene?.values).toEqual({})
  })

  it('exposes an option under its section, carries changes over, and taking it out unbinds it', () => {
    const background = sceneOption('clearcolor')
    const bound = toggleSceneBinding(structuredClone(picture), 'General', background)
    expect(bound.properties).toEqual([
      {
        name: 'scene_clearcolor',
        text: 'General: Background',
        type: 'color',
        value: '0.7 0.7 0.7',
      },
    ])
    expect(setSceneValue(bound, background, '1 0 0').properties[0]?.value).toBe('1 0 0')

    const removed = removeUserProperty(bound, 'scene_clearcolor')
    expect(removed.properties).toEqual([])
    expect(removed.scene?.bindings).toEqual({})
  })
})

describe('scene zoom', () => {
  const zoomed = setSceneValue(structuredClone(picture), sceneOption('zoom'), 2)

  it('shows a box magnified about the canvas centre, and maps a point back', () => {
    const box = { left: 1160, top: 540, width: 100, height: 100 }
    expect(zoomBox(box, zoomed)).toEqual({ left: 1360, top: 540, width: 200, height: 200 })
    expect(unzoomPoint(zoomed, 1360, 540)).toEqual([1160, 540])
  })

  it('leaves an unzoomed scene alone', () => {
    expect(unzoomPoint(structuredClone(picture), 100, 200)).toEqual([100, 200])
  })
})

describe('editedAgo', () => {
  const now = Date.UTC(2026, 2, 20, 12)
  it('reads recent edits in minutes and hours, then days, then a date', () => {
    expect(editedAgo(now - 20_000, now)).toBe('just now')
    expect(editedAgo(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(editedAgo(now - 3 * 3_600_000, now)).toBe('3 h ago')
    expect(editedAgo(now - 26 * 3_600_000, now)).toBe('yesterday')
    expect(editedAgo(now - 4 * 86_400_000, now)).toBe('4 days ago')
    expect(editedAgo(now - 40 * 86_400_000, now)).toMatch(/9|Feb/)
  })
})

describe('picking a sound', () => {
  it('turns away a file that is not audio, or is empty, before reading it', async () => {
    await expect(pickSound(new File(['x'], 'notes.txt'))).rejects.toThrow('MP3, OGG, WAV or FLAC')
    await expect(pickSound(new File([], 'rain.mp3'))).rejects.toThrow('empty')
  })
})

describe('layers that cover everything', () => {
  const covered = addEffectLayer(structuredClone(picture), 'screen')
  const layer = covered.layers.at(-1)
  if (layer?.kind !== 'image') throw new Error('expected a layer for effects')

  it('stay in place and let clicks through to the layers below', () => {
    expect(moveLayer(covered, layer.id, [0, 0])).toBe(covered)
    expect(layerAt(covered, 320, 180, null)?.id).not.toBe(layer.id)
    expect(layerKind(layer)).toBe('screen')
  })

  it('animate their look and effects, but have no place to animate', () => {
    const properties = new Set(channels(layer).map(({ property }) => property))
    expect([...properties]).toEqual(['alpha', 'brightness', 'color', 'visible'])
  })
})
