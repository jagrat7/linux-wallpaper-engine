import { firstPose, layerAt, layerBox, layerDrag, moveLayer, stepLayer } from './maker'
import { it, expect } from 'vite-plus/test'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import {
  DEFAULT_TIMING,
  sampleKeys,
  playbackFrame,
  curveKeys,
} from '@wallpaperx/contracts/maker-animation'
import {
  channels,
  editKeys,
  fitsClock,
  lastKey,
  moveKey,
  configureAnimation,
  animationFor,
  linkTargets,
  eventsOf,
  setEvents,
} from './maker-timeline'

const scene: MakerDocument = {
  version: 1,
  title: 'Test',
  width: 100,
  height: 100,
  properties: [],
  layers: [
    {
      kind: 'image',
      id: 17,
      name: 'Picture',
      visible: true,
      origin: [50, 50],
      scale: [1, 1],
      size: [100, 100],
      effects: [{ id: 18, effect: 'waterripple', visible: true, values: {} }],
    },
  ],
}

it('adds a starting pose and edits sorted keys without changing earlier history', () => {
  const y = channels(scene.layers[0])[1]
  const end = editKeys(scene, 17, y, 60, { frame: 60, value: 90 })
  const moved = editKeys(end, 17, y, 60, { frame: 40, value: 80 })
  const mid = editKeys(moved, 17, y, 20, { frame: 20, value: 10 })
  expect(channels(mid.layers[0])[1].keys.map((k) => k.frame)).toEqual([0, 20, 40])
  expect(lastKey(channels(end.layers[0])[1])).toBe(60)
  expect(y.keys).toEqual([])
  expect(lastKey(channels(editKeys(mid, 17, y, 40).layers[0])[1])).toBe(20)
})

it('keeps effect channels on the instance', () => {
  const strength = channels(scene.layers[0]).find((c) => c.field === 'ripplestrength.0')!
  const changed = editKeys(scene, 17, strength, 0, { frame: 0, value: 0.5 })
  expect(changed.layers[0]).toMatchObject({
    effects: [{ tracks: { 'ripplestrength.0': [{ frame: 0, value: 0.5 }] } }],
  })
})

it('holds endpoints and applies the renderer’s horizontal handles', () => {
  const keys = [
    { frame: 10, value: 1, outgoing: 0.75 },
    { frame: 30, value: 3 },
  ]
  expect(sampleKeys(keys, 0, 0)).toBe(1)
  expect(sampleKeys(keys, 20, 0)).toBeLessThan(2)
  expect(sampleKeys(keys, 60, 0)).toBe(3)
  expect(playbackFrame(75, DEFAULT_TIMING)).toBe(15)
  expect(playbackFrame(75, { ...DEFAULT_TIMING, mode: 'mirror' })).toBe(45)
  expect(playbackFrame(75, { ...DEFAULT_TIMING, mode: 'single' })).toBe(60)
})

it('offsets the full path on direct and group moves, using the first pose for dragging', () => {
  const layer = scene.layers[0]
  if (layer.kind !== 'image') throw new Error('expected image')
  const grouped: MakerDocument = {
    ...scene,
    layers: [
      {
        ...layer,
        parent: 30,
        tracks: {
          'origin.1': [
            { frame: 0, value: 10 },
            { frame: 20, value: 50, incoming: 0.25 },
          ],
          'scale.1': [{ frame: 0, value: 2 }],
        },
      },
      { kind: 'group', name: 'Group', visible: true, origin: [50, 50], id: 30 },
    ],
  }
  expect(firstPose(grouped.layers[0])).toMatchObject({ origin: [50, 10], scale: [1, 2] })
  const moved = moveLayer(grouped, 30, [50, 70])
  expect(moved.layers[0]).toMatchObject({
    origin: [50, 70],
    tracks: { 'origin.1': [{ value: 30 }, { value: 70, incoming: 0.25 }] },
  })
  const drag = moveLayer(moved, 17, [40, 25])
  expect(firstPose(drag.layers[0]).origin).toEqual([40, 25])
  expect(channels(drag.layers[0])[1].keys[1].value).toBe(65)
})

it('samples fractional frames in both directions across the mirror boundary', () => {
  const timing = { ...DEFAULT_TIMING, mode: 'mirror' as const }
  expect(playbackFrame(59.5, timing)).toBe(59.5)
  expect(playbackFrame(60.5, timing)).toBe(59.5)
  expect(playbackFrame(120 - 40 + 0.25, timing)).toBe(39.75)
})

it('wraps both sides of a late first key, dropping the endpoint only for smooth loops', () => {
  const keys = [
    { frame: 10, value: 0 },
    { frame: 50, value: 100 },
    { frame: 60, value: 12 },
  ]
  const smooth = { ...DEFAULT_TIMING, wraploop: true }
  const curve = curveKeys(keys, smooth)
  expect(sampleKeys(curve, 0, 0)).toBe(50)
  expect(sampleKeys(curve, 60, 0)).toBe(50)
  expect(curveKeys(keys, { ...smooth, mode: 'mirror' })).toEqual(keys)
  expect(curveKeys(keys, DEFAULT_TIMING)).toEqual(keys)
  expect(curveKeys(keys.slice(1), smooth)).toEqual([keys[1]])
  expect(curveKeys(keys.slice(2), smooth)).toEqual([])
})

it('keeps the legacy clock until an individual property changes, including its other axes', () => {
  const timing = { fps: 15, length: 60, mode: 'mirror' as const }
  const layer = scene.layers[0]
  if (layer.kind !== 'image') throw new Error('expected image')
  const old = {
    ...scene,
    timing,
    layers: [
      {
        ...layer,
        tracks: {
          'origin.0': [
            { frame: 0, value: 60 },
            { frame: 60, value: 75 },
          ],
          'origin.1': [{ frame: 30, value: 40 }],
          'scale.0': [{ frame: 60, value: 1 }],
        },
      },
    ],
  }
  const [x, y] = channels(old.layers[0])
  expect(animationFor(old, x, true).timing).toEqual(timing)
  expect(lastKey(y)).toBe(60)
  const smooth = { ...DEFAULT_TIMING, wraploop: true }
  const next = configureAnimation(old, 17, y, { timing: smooth, relative: true })
  const [nx, ny, scale] = channels(next.layers[0])
  expect(nx.keys).toEqual([{ frame: 0, value: 10 }])
  expect(ny.keys).toEqual([{ frame: 30, value: -10 }])
  expect(animationFor(next, nx, false)).toEqual({ timing: smooth, relative: true })
  expect(animationFor(next, scale, true).timing).toEqual(timing)
  const move = moveLayer(next, 17, [80, 45])
  expect(firstPose(move.layers[0]).origin).toEqual([80, 45])
  expect(channels(move.layers[0])[0].keys).toEqual(nx.keys)
  const absolute = configureAnimation(move, 17, channels(move.layers[0])[0], { timing })
  expect(channels(absolute.layers[0])[0].keys).toEqual([{ frame: 0, value: 80 }])
  expect(x.keys.length).toBe(2)
})

it('uses the installed renderer capability only for new clocks and starts offsets at zero', () => {
  const x = channels(scene.layers[0])[0]
  expect(animationFor(scene, x, false).timing.wraploop).toBeUndefined()
  const settings = animationFor(scene, x, true)
  expect(settings.timing.wraploop).toBe(true)
  const changed = editKeys(
    scene,
    17,
    x,
    20,
    { frame: 20, value: 5 },
    { ...settings, relative: true },
  )
  expect(channels(changed.layers[0])[0].keys[0]).toEqual({ frame: 0, value: 0 })
  expect(firstPose(changed.layers[0]).origin).toEqual([50, 50])
})

it('shows a dragged key at its new frame, past its neighbours, and leaves the rest alone', () => {
  const keys = [
    { frame: 0, value: 1 },
    { frame: 20, value: 2, outgoing: 0.3 },
    { frame: 40, value: 3 },
  ]
  expect(moveKey(keys, null)).toBe(keys)
  expect(moveKey(keys, { from: 20, to: 50 })).toEqual([keys[0], keys[2], { ...keys[1], frame: 50 }])
  const doc = keys.reduce(
    (current, key) => editKeys(current, 17, channels(current.layers[0])[0], key.frame, key),
    scene,
  )
  const dropped = editKeys(doc, 17, channels(doc.layers[0])[0], 20, { ...keys[1], frame: 50 })
  expect(channels(dropped.layers[0])[0].keys).toEqual(moveKey(keys, { from: 20, to: 50 }))
})

it('links siblings, keeps separate values, and detaches children when the parent loses its keys', () => {
  const x = channels(scene.layers[0])[0]
  const keyed = editKeys(scene, 17, x, 0, { frame: 0, value: 15 })
  const list = channels(keyed.layers[0])
  const scale = list.find((c) => c.field === 'scale.0')!
  expect(linkTargets(list, scale).map((c) => c.property)).toEqual(['origin'])
  expect(
    linkTargets(
      list,
      list.find((c) => c.effect)!,
    ).length,
  ).toBe(0)
  const linked = configureAnimation(keyed, 17, scale, { timing: DEFAULT_TIMING, parent: 'origin' })
  const child = channels(linked.layers[0]).find((c) => c.field === 'scale.0')!
  const both = editKeys(linked, 17, child, 35, { frame: 35, value: 2 })
  const current = channels(both.layers[0])
  expect(lastKey(current[0])).toBe(35)
  expect(linkTargets(current, current[0])).toEqual([])
  const timing = { fps: 12, length: 40, mode: 'mirror' as const }
  const changed = configureAnimation(both, 17, current[0], { timing, relative: true })
  const after = channels(changed.layers[0])
  expect(animationFor(changed, after[2], false)).toMatchObject({ timing, parent: 'origin' })
  expect(after[2].keys.at(-1)?.value).toBe(2)
  const removed = editKeys(changed, 17, after[0], 0)
  const independent = animationFor(removed, channels(removed.layers[0])[2], false)
  expect(independent.parent).toBeUndefined()
  expect(independent.timing).toEqual(timing)
})

it('checks only the keys a property brings when it moves to a shorter clock', () => {
  const at = (doc: MakerDocument, field: string) =>
    channels(doc.layers[0]).find((c) => c.effect === undefined && c.field === field)!
  let document = editKeys(scene, 17, at(scene, 'origin.0'), 60, { frame: 60, value: 1 })
  const short = { ...DEFAULT_TIMING, length: 30 }
  document = editKeys(document, 17, at(document, 'scale.0'), 0, { frame: 0, value: 1 })
  document = configureAnimation(document, 17, at(document, 'scale.0'), { timing: short })
  document = editKeys(document, 17, at(document, 'alpha.0'), 10, { frame: 10, value: 1 })
  const link = (parent: string) => {
    const alpha = at(document, 'alpha.0')
    const settings = { ...animationFor(document, alpha, false), parent }
    document = configureAnimation(document, 17, alpha, settings)
  }
  link('origin')
  link('scale')
  expect(animationFor(document, at(document, 'alpha.0'), false)).toMatchObject({
    parent: 'scale',
    timing: short,
  })
  expect(fitsClock(at(document, 'origin.0'), short)).toBe(false)
})

it('gates brightness on renderer support and offers active Cursor Ripple values on both versions', () => {
  const image = scene.layers[0]
  if (image.kind !== 'image') throw new Error('expected image')
  const layer = {
    ...image,
    brightness: 1.4,
    effects: [{ ...image.effects[0], effect: 'cursorripple' }],
  }
  const old = channels(layer)
  expect(old.some((c) => c.field === 'brightness.0')).toBe(false)
  expect(channels(layer, true).find((c) => c.field === 'brightness.0')).toMatchObject({
    base: 1.4,
    min: 0,
    step: 0.01,
  })
  expect(old.filter((c) => c.effect === 18).map((c) => c.field)).toEqual([
    'ripplescale.0',
    'ripplespeed.0',
    'rippledecay.0',
    'ripplestrength.0',
  ])
})

it('makes brightness keys relative and links other properties to them', () => {
  const at = (doc: MakerDocument, field: string) =>
    channels(doc.layers[0], true).find((c) => c.effect === undefined && c.field === field)!
  const lit = { ...scene, layers: [{ ...scene.layers[0], brightness: 1.5 }] } as MakerDocument
  const keyed = editKeys(lit, 17, at(lit, 'brightness.0'), 60, { frame: 60, value: 0.5 })
  const relative = configureAnimation(keyed, 17, at(keyed, 'brightness.0'), {
    timing: DEFAULT_TIMING,
    relative: true,
  })
  expect(at(relative, 'brightness.0').keys.map((key) => key.value)).toEqual([0, -1])
  const linked = configureAnimation(keyed, 17, at(keyed, 'alpha.0'), {
    timing: DEFAULT_TIMING,
    parent: 'brightness',
  })
  expect(at(linked, 'alpha.0').owner.animations?.alpha.parent).toBe('brightness')
})

it('offers what a text, group or particle layer can animate, and holds back what the renderer cannot', () => {
  const place = { name: 'L', visible: true, origin: [50, 50] as [number, number] }
  const fields = (layer: MakerDocument['layers'][number], can: boolean) => [
    ...new Set(channels(layer, can).map((channel) => channel.property)),
  ]
  const text = {
    ...place,
    id: 1,
    kind: 'text' as const,
    text: 'Hi',
    font: 'fonts/Arial.ttf',
    pointSize: 20,
    color: '1 1 1',
  }
  expect(fields(text, true)).toEqual(['origin', 'pointsize', 'color', 'scale', 'angles', 'alpha'])
  expect(fields(text, false)).toEqual(['origin', 'pointsize'])
  expect(fields({ ...place, id: 1, kind: 'group' }, false)).toEqual(['origin', 'scale', 'angles'])
  const particle = { ...place, id: 1, kind: 'particle' as const, preset: 'snow-2' }
  expect(fields(particle, false)).not.toContain('origin')
  expect(fields(particle, true)).toEqual([
    'origin',
    'scale',
    'angles',
    'parallaxDepth',
    'count',
    'rate',
    'size',
    'speed',
    'lifetime',
    'alpha',
    'colorn',
  ])
  const placed = { ...scene, layers: [particle] }
  const origin = channels(particle, true)[0]
  const path = editKeys(
    placed,
    1,
    origin,
    60,
    { frame: 60, value: 100 },
    { timing: DEFAULT_TIMING, relative: true },
  )
  const absolute = configureAnimation(path, 1, channels(path.layers[0], true)[0], {
    timing: DEFAULT_TIMING,
  })
  expect(channels(absolute.layers[0], true)[0].keys.map((key) => key.value)).toEqual([50, 150])
  const document = { ...scene, layers: [text] }
  const size = channels(text)[2]
  const keyed = editKeys(document, 1, size, 0, { frame: 0, value: 40 })
  expect(firstPose(keyed.layers[0])).toMatchObject({ pointSize: 40 })
})

it('places, picks and drags a layer where its animated group shows it', () => {
  const document: MakerDocument = {
    ...scene,
    width: 200,
    height: 200,
    layers: [
      {
        kind: 'solid',
        id: 17,
        name: 'Card',
        visible: true,
        origin: [120, 100],
        size: [20, 10],
        color: '1 1 1',
        parent: 30,
      },
      {
        kind: 'group',
        id: 30,
        name: 'Group',
        visible: true,
        origin: [100, 100],
        tracks: {
          'origin.0': [{ frame: 0, value: 80 }],
          'scale.0': [{ frame: 0, value: 2 }],
          'scale.1': [{ frame: 0, value: 2 }],
          'angles.2': [{ frame: 0, value: 90 }],
        },
      },
    ],
  }
  const [card] = document.layers
  const middle = (placed: MakerDocument) => {
    const { left, top, width, height } = layerBox(placed.layers[0], placed)
    return [left + width / 2, top + height / 2].map(Math.round)
  }
  // 20 to the right of the group, doubled and turned a quarter clockwise, is 40 below it
  expect(middle(document)).toEqual([80, 140])
  expect(layerBox(card, document)).toMatchObject({ width: 40, height: 20 })
  expect(layerAt(document, 80, 158)?.id).toBe(17)
  expect(layerAt(document, 95, 140)).toBeNull()
  const dragged = moveLayer(document, 17, layerDrag(card, document, [80, 140])(80, 160)!)
  expect(dragged.layers[0].origin.map(Math.round)).toEqual([130, 100])
  expect(middle(dragged)).toEqual([80, 160])
  expect(middle(moveLayer(document, 17, stepLayer(card, document, 10, 0)))).toEqual([90, 140])
  expect(middle(moveLayer(document, 30, [90, 100]))).toEqual([90, 140])
})

it('keeps events in frame order and hands them to the parent when properties are linked', () => {
  const x = channels(scene.layers[0])[0]
  let document = editKeys(scene, 17, x, 0, { frame: 0, value: 15 })
  const at = (property: string) =>
    channels(document.layers[0]).find((c) => c.effect === undefined && c.property === property)!
  document = setEvents(document, 17, at('origin'), [
    { name: 'land', frame: 40 },
    { name: 'jump', frame: 5 },
  ])
  expect(eventsOf(at('origin')).map((event) => event.name)).toEqual(['jump', 'land'])
  document = editKeys(document, 17, at('scale'), 0, { frame: 0, value: 2 })
  document = setEvents(document, 17, at('scale'), [{ name: 'grow', frame: 20 }])
  document = configureAnimation(document, 17, at('scale'), {
    ...animationFor(document, at('scale'), false),
    parent: 'origin',
  })
  expect(eventsOf(at('scale')).map((event) => event.name)).toEqual(['jump', 'grow', 'land'])
  expect(at('scale').owner.animations?.scale.events).toBeUndefined()
  const orphaned = editKeys(document, 17, at('origin'), 0)
  const { scale, origin } = channels(orphaned.layers[0])[0].owner.animations!
  expect(scale).toMatchObject({ parent: undefined, events: eventsOf(at('origin')) })
  expect(origin.events).toBeUndefined()
  document = setEvents(document, 17, at('scale'), [])
  expect(eventsOf(at('origin'))).toEqual([])
  expect(at('origin').keys).toHaveLength(1)
})
