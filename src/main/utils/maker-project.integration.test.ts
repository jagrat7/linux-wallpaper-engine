import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { nextMakerId, type MakerDocument, type MakerLayer } from '@wallpaperx/contracts/maker'
import { createTestEnv } from '#test/helpers/test-env'
import { waitFor } from '#test/helpers/fake-commands'
import { decodePng, differingShare, distinctColors, testPicture } from '../../../dev/maker/png'
import { hostCommandExists, hostExecFileAsync } from './host'
import {
  bindDocument,
  buildProject,
  makerPreviewResponse,
  newDocument,
  renderProject,
  showInPreview,
  streamProject,
  writeProject,
} from './maker-project'
import { TEX_FLAGS, encodeTex } from './tex'

const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
// Rendering opens a renderer window for a second per capture, so it is opt-in:
//   LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-project.integration.test.ts
const canRender =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('linux-wallpaperengine'))

// A renderer with the off-screen mode (dev/re/patches/portghost-headless.patch)
const help = canRender
  ? await hostExecFileAsync('linux-wallpaperengine', ['--help']).then(
      ({ stdout }) => stdout,
      () => '',
    )
  : ''
const canStream = /\s--headless\s/.test(help) && /\s--frame-stream\s/.test(help)

const WIDTH = 640
const HEIGHT = 360
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-test-'))
const projects = path.join(scratch, 'projects')

afterAll(async () => {
  await fs.rm(scratch, { recursive: true, force: true })
})

const scene = (document: MakerDocument) => {
  const file = buildProject(document).files.find((entry) => entry.path === 'scene.json')
  return JSON.parse(file?.data ?? '{}')
}

async function render(name: string, document: MakerDocument, headless = false) {
  const projectDir = await write(name, document)
  const png = await renderProject({ projectDir, assetsDir, width: WIDTH, height: HEIGHT, headless })
  return { projectDir, pixels: decodePng(png) }
}

async function write(name: string, document: MakerDocument) {
  const projectDir = path.join(projects, name)
  await writeProject(projectDir, buildProject(document), assetsDir)
  await fs.writeFile(
    path.join(projectDir, 'materials/background.tex'),
    encodeTex({
      width: WIDTH,
      height: HEIGHT,
      rgba: testPicture(WIDTH, HEIGHT),
      flags: TEX_FLAGS.clampUvs,
    }),
  )
  await fs.writeFile(
    path.join(projectDir, 'materials/red.tex'),
    encodeTex({
      width: 60,
      height: 40,
      rgba: Buffer.alloc(60 * 40 * 4, Buffer.from([255, 0, 0, 255])),
      flags: TEX_FLAGS.clampUvs,
    }),
  )
  return projectDir
}

const composed = (dx: number): MakerDocument => {
  const document = newDocument('composed', WIDTH, HEIGHT)
  const solid = (id: number, [x, y]: [number, number], color: string) =>
    ({
      kind: 'solid',
      id,
      name: 'Solid color',
      visible: true,
      origin: [x + dx, y],
      size: [100, 100],
      color,
      parent: 30,
    }) satisfies MakerLayer
  document.layers.push(
    { ...solid(20, [WIDTH / 2 - dx, 180], '0 0 0'), size: [WIDTH, HEIGHT], parent: undefined },
    solid(31, [270, 160], '1 0 0'),
    solid(32, [400, 180], '0 0 1'),
    {
      kind: 'image',
      id: 30,
      name: 'Composition',
      visible: true,
      origin: [320 + dx, 180],
      size: [200, 200],
      scale: [1, 1],
      effects: [],
    },
  )
  return document
}

const at = ({ pixels }: { pixels: ReturnType<typeof decodePng> }, x: number, y: number) => [
  ...pixels.rgba.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3),
]

const rippling = () => {
  const document = newDocument('rippling', WIDTH, HEIGHT)
  const [layer] = document.layers
  if (layer.kind !== 'image') throw new Error('expected an image layer')
  layer.effects.push({
    id: nextMakerId(document),
    effect: 'waterripple',
    visible: true,
    values: { ripplestrength: 0.4 },
  })
  return document
}

// The live renderers of this test run, by the project folder in their command line
const renderersOf = async (projectDir: string) => {
  const pids = await fs.readdir('/proc').then((names) => names.filter((name) => /^\d+$/.test(name)))
  const lines = await Promise.all(
    pids.map((pid) => fs.readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')),
  )
  return lines.filter((line) => line.includes('--frame-stream') && line.includes(projectDir))
}

const requestPreview = (id: string, ready: Promise<unknown> = Promise.resolve()) =>
  makerPreviewResponse(new Request(`maker-preview://project/${id}`), async () => {
    await ready
    return {
      install: { root: projects, assetsDir },
      canRender: true,
      canStream: true,
      canEditLive: true,
      canWrapLoop: help.includes('wraploop'),
      canAnimateLayers: help.includes('layer-keyframes'),
      canRunEvents: help.includes('animation-events'),
      projects: [],
    }
  })

async function openPreview(id: string) {
  const reader = (await requestPreview(id)).body!.getReader()
  const next = async () => Buffer.from((await reader.read()).value!).subarray(16)
  return { next, close: () => reader.cancel() }
}

const copies = async () =>
  (await fs.readdir(scratch)).filter((name) => name.startsWith('.wallpaperx-preview-'))

const sound = (loop: boolean, visible = true): MakerLayer => ({
  kind: 'sound',
  id: 18,
  name: 'rain',
  visible,
  origin: [320, 180],
  sound: 'sounds/rain.ogg',
  loop,
  volume: 0.5,
})

function animatedChild() {
  const document = composed(0)
  const red = document.layers[2]
  if (red.kind !== 'solid') throw new Error('expected solid')
  document.layers[2] = {
    ...red,
    tracks: {
      'origin.1': [
        { frame: 0, value: 160, outgoing: 0.3 },
        { frame: 60, value: 200, incoming: 0.3 },
      ],
    },
  }
  return document
}

/** A caption, a group with a solid in it and an emitter: keyed, and set by hand to look the same. */
function lively() {
  const place = { visible: true, name: 'Layer' }
  const solid = {
    ...place,
    kind: 'solid' as const,
    id: 31,
    size: [60, 40] as [number, number],
    color: '1 0 0',
  }
  const caption = {
    ...place,
    kind: 'text' as const,
    id: 40,
    origin: [440, 100] as [number, number],
    text: 'Hello',
    font: 'fonts/RobotoMono-Regular.ttf',
  }
  const emitter = { ...place, kind: 'particle' as const, id: 41, preset: 'snow-2' }
  const base = newDocument('lively', WIDTH, HEIGHT)
  const keyed: MakerDocument = {
    ...base,
    layers: [
      ...base.layers,
      { ...solid, origin: [160, 180], parent: 30 },
      {
        ...place,
        kind: 'group',
        id: 30,
        origin: [160, 180],
        tracks: {
          'scale.0': [{ frame: 0, value: 1.5 }],
          'angles.2': [{ frame: 0, value: 30 }],
          'origin.0': [{ frame: 0, value: 200 }],
        },
      },
      {
        ...caption,
        pointSize: 20,
        color: '1 1 1',
        tracks: {
          'pointsize.0': [
            { frame: 0, value: 50 },
            { frame: 60, value: 30 },
          ],
          'color.0': [{ frame: 0, value: 0 }],
        },
      },
      {
        ...emitter,
        origin: [320, 180],
        tracks: { 'origin.1': [{ frame: 0, value: 100 }], 'size.0': [{ frame: 0, value: 3 }] },
      },
    ],
  }
  const still: MakerDocument = {
    ...base,
    layers: [
      ...base.layers,
      {
        ...place,
        kind: 'image',
        id: 31,
        origin: [200, 180],
        size: [60, 40],
        scale: [1.5, 1],
        rotation: 30,
        effects: [],
        texture: 'red',
      },
      { ...caption, pointSize: 50, color: '0 1 1' },
      { ...emitter, origin: [320, 100], overrides: { size: 3 } },
    ],
  }
  return { still, keyed }
}

describe('scene project generator', () => {
  it('saves linked sibling references in both directions without modifying the document', () => {
    const doc = rippling()
    const layer = doc.layers[0]
    if (layer.kind !== 'image') throw new Error('expected image')
    const timing = { fps: 20, length: 48, mode: 'mirror' as const }
    const key = [{ frame: 0, value: 1 }]
    doc.layers[0] = {
      ...layer,
      tracks: { 'origin.0': key, 'alpha.0': key, 'visible.0': key },
      animations: {
        origin: { timing },
        alpha: { timing, parent: 'origin' },
        visible: { timing, parent: 'origin' },
      },
    }
    const before = JSON.stringify(doc)
    const [image] = scene(doc).objects
    expect(image.origin.animation.options).toEqual({
      ...timing,
      children: [{ key: 'alpha' }, { key: 'visible' }],
    })
    expect(image.alpha.animation.options).toEqual({ ...timing, parent: { key: 'origin' } })
    expect(JSON.stringify(doc)).toBe(before)
    doc.layers[0] = { ...doc.layers[0], visible: false }
    expect(scene(doc).objects[0].origin.animation.options.children).toEqual([{ key: 'alpha' }])
  })

  it.skipIf(!canStream || !help.includes('animation-events'))(
    "runs a layer's animationEvent script at the event's frame",
    async () => {
      const document = composed(0)
      const layer = document.layers[2]
      if (layer.kind !== 'solid') throw new Error('expected solid')
      const timing = { fps: 4, length: 8, mode: 'loop' as const }
      document.layers[2] = {
        ...layer,
        tracks: { 'parallaxDepth.0': [{ frame: 0, value: 1 }] },
        animations: { parallaxDepth: { timing, events: [{ name: 'paint', frame: 4 }] } },
      }
      const projectDir = await write('wpx-event', document)
      const file = path.join(projectDir, 'scene.json')
      const saved = JSON.parse(await fs.readFile(file, 'utf8'))
      const solid = saved.objects.find((object: { id: number }) => object.id === 31)
      expect(solid.parallaxDepth.animation.options.events).toEqual([{ name: 'paint', frame: 4 }])
      solid.color = {
        value: solid.color,
        script:
          "export function animationEvent(event, value) { if (event.name === 'paint' && event.frame === 4) { value.x = 0; value.y = 1 } return value }",
      }
      // The event must not leave this layer's update() with the other layer as thisLayer
      const blue = saved.objects.find((object: { id: number }) => object.id === 32)
      blue.color = {
        value: blue.color,
        script:
          'export function update(value) { value.z = thisLayer.origin.x > 0 ? 1 : 0; return value }',
      }
      await fs.writeFile(file, JSON.stringify(saved))
      const reader = streamProject({
        projectDir,
        assetsDir,
        width: WIDTH,
        height: HEIGHT,
        fps: 30,
      }).getReader()
      // The square's middle goes from red to green a second in
      const colors: string[] = []
      const other = new Set<string>()
      const color = (pixels: Buffer, x: number, y: number) =>
        [...pixels.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)].join()
      try {
        while (colors.at(-5) !== '0,255,0' && colors.length < 120) {
          const pixels = Buffer.from((await reader.read()).value!).subarray(16)
          colors.push(color(pixels, 270, 160))
          other.add(color(pixels, 400, 180))
        }
      } finally {
        await reader.cancel()
      }
      expect(new Set(colors)).toEqual(new Set(['255,0,0', '0,255,0']))
      expect(other).toEqual(new Set(['0,0,255']))
    },
    30000,
  )

  it('samples simultaneous property clocks and relative Y without translating offsets twice', () => {
    const doc = animatedChild()
    const layer = doc.layers[2]
    if (layer.kind !== 'solid') throw new Error('expected solid')
    doc.layers[2] = {
      ...layer,
      animations: {
        origin: { relative: true, timing: { mode: 'loop', wraploop: true, fps: 20, length: 40 } },
        color: { timing: { mode: 'mirror', fps: 10, length: 10 } },
      },
      tracks: {
        'origin.1': [
          { frame: 0, value: 0 },
          { frame: 20, value: 40 },
          { frame: 40, value: 99 },
        ],
        'color.0': [
          { frame: 0, value: 1 },
          { frame: 10, value: 0 },
        ],
      },
    }
    const red = scene(doc).objects[2]
    expect(red.origin.animation).toMatchObject({
      relative: true,
      options: { mode: 'loop', wraploop: true, fps: 20, length: 40 },
      c0: [{ value: 0 }],
      c1: [{ value: 0 }, { value: -40 }],
      c2: [{ value: 0 }],
    })
    const sample = (seconds: number) => JSON.parse(bindDocument(doc, { seconds }).values).default
    expect(sample(1.5).WPX_31_origin).toBe('-50.00000 0.00000 0.00000')
    expect(sample(1.5).WPX_31_color).toBe('0.50000 0.00000 0.00000')
    expect(sample(2)).toEqual(sample(0))
  })

  it.skipIf(!canStream || !help.includes('wraploop'))(
    'renders the returning half of a relative loop at the preview position',
    async () => {
      const doc = animatedChild()
      const layer = doc.layers[2]
      if (layer.kind !== 'solid') throw new Error('expected solid')
      doc.layers[2] = {
        ...layer,
        animations: {
          origin: { relative: true, timing: { mode: 'loop', wraploop: true, fps: 4, length: 8 } },
        },
        tracks: {
          'origin.1': [
            { frame: 0, value: 0 },
            { frame: 4, value: 40 },
          ],
        },
      }
      const projectDir = await write('wpx-wrap', doc)
      const reference = composed(0)
      reference.layers[2] = { ...reference.layers[2], origin: [270, 180] }
      const middle = await render('wrap-midpoint', reference, true)
      const previous = process.env.LWE_FIXEDSTEP
      process.env.LWE_FIXEDSTEP = '0.25'
      try {
        const reader = streamProject({
          projectDir,
          assetsDir,
          width: WIDTH,
          height: HEIGHT,
          fps: 30,
        }).getReader()
        try {
          for (;;) {
            const frame = Buffer.from((await reader.read()).value!)
            if (frame.readUInt32LE(12) < 6) continue
            expect(frame.readUInt32LE(12)).toBe(6)
            expect(frame.subarray(16).equals(middle.pixels.rgba)).toBe(true)
            break
          }
        } finally {
          await reader.cancel()
        }
      } finally {
        if (previous === undefined) delete process.env.LWE_FIXEDSTEP
        else process.env.LWE_FIXEDSTEP = previous
      }
    },
    30000,
  )

  it('writes native keyframes in parent space and samples the same curve for live edits', () => {
    const document = animatedChild()
    const { origin } = scene(document).objects[2]
    expect(origin.animation).toMatchObject({
      options: { fps: 30, length: 60, mode: 'loop' },
      c0: [
        {
          frame: 0,
          value: -50,
          front: { enabled: true, x: 1, y: 0 },
          back: { enabled: true, x: -1, y: 0 },
        },
      ],
      c1: [
        { frame: 0, value: 20, front: { enabled: true, x: 0.6, y: 0 } },
        { frame: 60, value: -20, back: { enabled: true, x: -0.6, y: 0 } },
      ],
      c2: [{ frame: 0, value: 0 }],
    })
    const midway = bindDocument(document, 30)
    expect(midway.shape).toEqual(bindDocument(document, 0).shape)
    expect(JSON.parse(midway.values).default.WPX_31_origin).toBe('-50.00000 0.00000 0.00000')
  })

  it.skipIf(!canStream)(
    'seeks grouped keyframes to the same midpoint as a static child',
    async () => {
      const animated = animatedChild()
      const reference = composed(0)
      reference.layers[2] = { ...reference.layers[2], origin: [270, 180] }
      const middle = await render('midpoint', reference, true)
      await write('wpx-grouped', animated)
      const preview = await openPreview('wpx-grouped')
      try {
        const before = await preview.next()
        expect(before.equals(middle.pixels.rgba)).toBe(false)
        await expect.poll(() => showInPreview('wpx-grouped', animated, 30)).toBe(true)
        await expect.poll(async () => (await preview.next()).equals(middle.pixels.rgba)).toBe(true)
      } finally {
        await preview.close()
      }
    },
    30000,
  )

  it('animates omitted defaults and shader overrides, preserving unkeyed channels', () => {
    const document = rippling()
    const layer = document.layers[0]
    if (layer.kind !== 'image') throw new Error('expected image')
    const key = [{ frame: 0, value: 0.25 }]
    document.layers[0] = {
      ...layer,
      tracks: {
        'scale.0': key,
        'angles.2': [{ frame: 0, value: 90 }],
        'alpha.0': key,
        'color.2': key,
        'visible.0': key,
        'parallaxDepth.1': key,
      },
      effects: [{ ...layer.effects[0], tracks: { 'ripplestrength.0': key } }],
    }
    const [image] = scene({ ...document, timing: { mode: 'mirror', fps: 24, length: 72 } }).objects
    expect(image.scale.animation.c2).toMatchObject([{ frame: 0, value: 1 }])
    expect(image.angles.animation.c2[0].value).toBeCloseTo(-Math.PI / 2)
    expect(image.alpha.animation.options).toEqual({
      mode: 'mirror',
      fps: 24,
      length: 72,
    })
    expect(image.color.animation.c2).toMatchObject(key)
    expect(image.visible.animation.c0).toMatchObject(key)
    const hidden = { ...document, layers: [{ ...document.layers[0], visible: false }] }
    expect(scene(hidden).objects[0].visible).toBe(false)
    expect(JSON.parse(bindDocument(hidden).files['scene.json']).objects[0].visible).toBe(false)
    expect(image.parallaxDepth.animation.c1).toMatchObject(key)
    expect(
      image.effects[0].passes[0].constantshadervalues.ripplestrength.animation.c0,
    ).toMatchObject(key)
  })

  it.skipIf(!canStream)(
    'plays saved keyframes and seeks the editable preview to the same pixels',
    async () => {
      const document = newDocument('animated', WIDTH, HEIGHT)
      const layer = document.layers[0]
      if (layer.kind !== 'image') throw new Error('expected image')
      document.layers[0] = {
        ...layer,
        tracks: {
          'origin.1': [
            { frame: 0, value: 180 },
            { frame: 12, value: 240 },
          ],
          'visible.0': [
            { frame: 0, value: 0 },
            { frame: 12, value: 1 },
          ],
          'color.0': [
            { frame: 0, value: 1 },
            { frame: 12, value: 0 },
          ],
        },
      }
      const animated = { ...document, timing: { mode: 'single' as const, fps: 30, length: 12 } }
      const projectDir = await write('wpx-animation', animated)
      const reader = streamProject({
        projectDir,
        assetsDir,
        width: WIDTH,
        height: HEIGHT,
        fps: 30,
      }).getReader()
      let end = Buffer.alloc(0)
      try {
        for (let i = 0; i < 30; i++) {
          const frame = Buffer.from((await reader.read()).value!)
          end = frame.subarray(16)
          if (frame.readUInt32LE(12) > 24) break
        }
      } finally {
        await reader.cancel()
      }
      const preview = await openPreview('wpx-animation')
      try {
        const start = await preview.next()
        expect(start.equals(end)).toBe(false)
        await expect.poll(() => showInPreview('wpx-animation', animated, 12)).toBe(true)
        await expect.poll(async () => (await preview.next()).equals(end)).toBe(true)
      } finally {
        await preview.close()
      }
    },
    30000,
  )

  it('keeps Cursor Ripple passes live and writes native brightness and ripple keys', () => {
    const document = rippling()
    const image = document.layers[0]
    if (image.kind !== 'image') throw new Error('expected image')
    const keys = [
      { frame: 0, value: 1 },
      { frame: 30, value: 0 },
    ]
    document.layers[0] = {
      ...image,
      tracks: { 'brightness.0': keys },
      effects: [
        { ...image.effects[0], effect: 'cursorripple', tracks: { 'ripplestrength.0': keys } },
      ],
    }
    const saved = scene(document).objects[0]
    expect(saved.brightness).toMatchObject({ value: 1, animation: { c0: keys } })
    const pass = saved.effects[0].passes[2]
    expect(pass.constantshadervalues.ripplestrength.animation.c0).toMatchObject(keys)
    const mid = bindDocument(document, 15)
    expect(mid.shape).toBe(bindDocument(document).shape)
    expect(JSON.parse(mid.values).default).toMatchObject({
      WPX_17_brightness: '0.5',
      [`WPX_${pass.id}_ripplestrength`]: '0.5',
    })
  })

  // One key holds a value from the first frame, so a keyed layer must look like the still one
  it('writes keys on text, groups and particles, and seeks them without a restart', () => {
    const { still, keyed } = lively()
    const objects = Object.fromEntries(
      scene(keyed).objects.map((object: { id: number }) => [object.id, object]),
    )
    expect(objects[40].pointsize.animation.c0).toMatchObject([{ value: 50 }, { value: 30 }])
    expect(objects[40].color.animation).toMatchObject({ c0: [{ value: 0 }], c1: [{ value: 1 }] })
    expect(objects[30].angles.animation.c2[0].value).toBeCloseTo(-Math.PI / 6)
    expect(objects[30].scale.animation).toMatchObject({ c0: [{ value: 1.5 }], c1: [{ value: 1 }] })
    expect(objects[41].origin.animation.c1).toMatchObject([{ value: 260 }])
    expect(objects[41].instanceoverride.size.animation.c0).toMatchObject([{ value: 3 }])
    const [start, later] = [bindDocument(keyed), bindDocument(keyed, 30)]
    expect(later.shape).toBe(start.shape)
    expect(JSON.parse(later.values).default).toMatchObject({
      WPX_40_pointsize: '40',
      WPX_41_size: '3',
      WPX_30_scale: '1.50000 1.00000 1.00000',
    })
    expect(JSON.parse(bindDocument(still).values).default).not.toHaveProperty('WPX_41_origin')
  })

  it.skipIf(!canStream || !help.includes('layer-keyframes'))(
    'plays saved text and group keys like the same layers set by hand',
    async () => {
      const { still, keyed } = lively()
      const quiet = (document: MakerDocument) => ({
        ...document,
        // Particles start at random, and only the first frame of a caption's size is compared
        layers: document.layers.filter(({ kind }) => kind !== 'particle'),
        timing: { fps: 1, length: 36000, mode: 'loop' as const },
      })
      const expected = await render('still-layers', quiet(still), true)
      const played = await render('keyed-layers', quiet(keyed), true)
      expect(differingShare(played.pixels, expected.pixels)).toBeLessThan(0.002)
      const bare = {
        ...keyed,
        layers: keyed.layers.map((layer) => ({ ...layer, tracks: undefined })),
      }
      const unkeyed = await render('unkeyed-layers', quiet(bare), true)
      expect(differingShare(unkeyed.pixels, expected.pixels)).toBeGreaterThan(0.01)
    },
    60000,
  )

  it.skipIf(!canStream || !help.includes('layer-keyframes'))(
    "moves a child particle system at its parent's speed",
    async () => {
      // One particle falls from the middle; the brightest it gets a hundred pixels lower
      const below = async (speed: number) => {
        const document: MakerDocument = {
          ...newDocument('child-speed', WIDTH, HEIGHT),
          layers: [
            {
              kind: 'particle',
              id: 41,
              name: 'Parent',
              visible: true,
              origin: [320, 180],
              preset: 'snow-2',
              overrides: { speed },
            },
          ],
        }
        const projectDir = await write(`child-speed-${speed}`, document)
        const save = (name: string, particle: object) =>
          fs.writeFile(
            path.join(projectDir, 'particles/presets', name),
            JSON.stringify({ material: 'materials/particle/halo.json', maxcount: 1, ...particle }),
          )
        await save('snowstorm.json', {
          children: [{ id: 1, name: 'particles/presets/snowstormfog.json' }],
          emitter: [],
          renderer: [{ id: 2, name: 'sprite' }],
        })
        await save('snowstormfog.json', {
          emitter: [{ id: 1, name: 'sphererandom', rate: 100, distancemin: 0, distancemax: 0 }],
          initializer: [
            { id: 2, name: 'lifetimerandom', min: 100, max: 100 },
            { id: 3, name: 'sizerandom', min: 60, max: 60 },
          ],
          operator: [{ id: 4, name: 'movement', gravity: '0 -400 0', drag: 0 }],
          renderer: [{ id: 5, name: 'sprite' }],
        })
        const reader = streamProject({
          projectDir,
          assetsDir,
          width: WIDTH,
          height: HEIGHT,
          fps: 30,
        }).getReader()
        const peak = { middle: 0, below: 0 }
        try {
          // By time: a picture that stands still sends few frames
          for (const end = Date.now() + 3000; Date.now() < end;) {
            const pixels = Buffer.from((await reader.read()).value!).subarray(16)
            peak.middle = Math.max(peak.middle, pixels[(180 * WIDTH + 320) * 4])
            peak.below = Math.max(peak.below, pixels[(280 * WIDTH + 320) * 4])
          }
        } finally {
          await reader.cancel()
        }
        return peak
      }
      const [moving, still] = await Promise.all([below(1), below(0)])
      expect(moving.below - still.below).toBeGreaterThan(50)
      expect(still.middle - still.below).toBeGreaterThan(50)
    },
    30000,
  )

  it.skipIf(!canStream || !help.includes('layer-keyframes'))(
    'plays saved brightness keys in a headless render',
    async () => {
      const document = newDocument('brightness', WIDTH, HEIGHT)
      const image = document.layers[0]
      if (image.kind !== 'image') throw new Error('expected image')
      document.layers[0] = { ...image, tracks: { 'brightness.0': [{ frame: 0, value: 0.4 }] } }
      const keyed = await render('keyed-brightness', document, true)
      document.layers[0] = { ...image, brightness: 0.4 }
      const still = await render('still-brightness', document, true)
      expect(distinctColors(still.pixels)).toBeGreaterThan(100)
      expect(differingShare(keyed.pixels, still.pixels)).toBe(0)
    },
    30000,
  )

  it('writes an image layer with Water Ripple the way the editor saved it', () => {
    // docs/re/live-editor.md, steps 1 and 2: a 1920x1080 picture named gradient8, then
    // Water Ripple with Ripple strength raised from 0.1 to 0.25
    const document = newDocument('re-test-retry', 1920, 1080, 'gradient8')
    const [layer] = document.layers
    if (layer.kind !== 'image') throw new Error('expected an image layer')
    layer.effects.push({
      id: 19,
      effect: 'waterripple',
      visible: true,
      values: { ripplestrength: 0.25 },
    })

    expect(scene(document).objects).toEqual([
      {
        disablepropagation: false,
        effects: [
          {
            file: 'effects/waterripple/effect.json',
            id: 19,
            name: '',
            passes: [
              {
                constantshadervalues: {
                  animationspeed: 0.15,
                  ratio: 1,
                  ripplestrength: 0.25,
                  scale: 1,
                  scrolldirection: 0,
                  scrollspeed: 0,
                },
                id: 20,
                textures: [null, null, 'effects/waterripplenormal'],
              },
            ],
            visible: true,
          },
        ],
        id: 17,
        image: 'models/gradient8.json',
        name: 'gradient8',
        origin: '960.00000 540.00000 0.00000',
        size: '1920.00000 1080.00000',
      },
    ])
  })

  it('writes a text colour with decimals, so the renderer reads unit channels', () => {
    const document = newDocument('caption', WIDTH, HEIGHT)
    document.layers.push({
      kind: 'text',
      id: nextMakerId(document),
      name: 'Text',
      visible: true,
      origin: [WIDTH / 2, HEIGHT / 2],
      text: 'Good evening',
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 32,
      color: '1 1 1',
    })
    const caption = scene(document).objects.find((object: { text?: string }) => object.text)
    expect(caption).toMatchObject({ color: '1.00000 1.00000 1.00000', text: 'Good\tevening' })
  })

  it('writes a solid color as a utility model with its own dimensions', () => {
    const document = newDocument('solid color', WIDTH, HEIGHT)
    document.layers.push({
      kind: 'solid',
      id: nextMakerId(document),
      name: 'Solid color',
      visible: true,
      origin: [100, 80],
      size: [256, 256],
      color: '1 0.5 0',
    })

    expect(scene(document).objects[1]).toMatchObject({
      image: 'models/util/solidlayer.json',
      // Y counts up from the bottom in scene.json
      origin: '100.00000 280.00000 0.00000',
      size: '256.00000 256.00000',
      color: '1.00000 0.50000 0.00000',
    })
  })

  it('writes changed picture settings and keeps a bound opacity', () => {
    const document = newDocument('picture settings', WIDTH, HEIGHT)
    const [layer] = document.layers
    if (layer.kind !== 'image') throw new Error('expected an image layer')
    const original = scene(document).objects
    Object.assign(layer, {
      rotation: 0,
      alpha: 1,
      brightness: 1,
      color: '1 1 1',
      colorBlendMode: 0,
    })
    expect(scene(document).objects).toEqual(original)

    document.properties.push({ name: 'opacity', text: 'Opacity', type: 'slider', value: '0.5' })
    Object.assign(layer, {
      rotation: 90,
      alpha: 0.5,
      bindings: { alpha: 'opacity' },
      brightness: 1.5,
      color: '1 0.5 0',
      colorBlendMode: 2,
    })
    expect(scene(document).objects[0]).toMatchObject({
      angles: '0.00000 0.00000 -1.57080',
      alpha: { user: 'opacity', value: 0.5 },
      brightness: 1.5,
      color: '1.00000 0.50000 0.00000',
      colorBlendMode: 2,
    })
  })

  it('writes the editor’s scene defaults for a document with no scene options', () => {
    expect(scene(newDocument('plain', WIDTH, HEIGHT)).general).toMatchObject({
      bloom: false,
      bloomstrength: 2,
      cameraparallax: false,
      camerashake: false,
      clearcolor: '0.70000 0.70000 0.70000',
      gravitydirection: '0.00000 -1.00000 0.00000',
      perspectiveoverridefov: 90,
      windenabled: false,
      zoom: 1,
    })
  })

  it('writes each layer’s non-default parallax depth independently of the scene toggle', () => {
    const document = newDocument('layer depths', WIDTH, HEIGHT)
    const [layer] = document.layers
    if (layer.kind !== 'image') throw new Error('expected an image layer')
    document.layers[0] = { ...layer, parallaxDepth: [1, 1] }
    document.layers.push({
      kind: 'particle',
      id: nextMakerId(document),
      name: 'Snow',
      visible: true,
      origin: [WIDTH / 2, HEIGHT / 2],
      preset: 'snow-2',
      parallaxDepth: [0, 0.5],
    })

    const [image, particle] = scene(document).objects
    expect(image).not.toHaveProperty('parallaxDepth')
    expect(particle.parallaxDepth).toBe('0.00000 0.50000')
    document.layers[0] = { ...layer, parallaxDepth: [-1, 2] }
    expect(scene(document).objects[0].parallaxDepth).toBe('-1.00000 2.00000')
  })

  it('writes only non-default particle multipliers and color as instance overrides', () => {
    const document = newDocument('particle settings', WIDTH, HEIGHT)
    const particle = {
      kind: 'particle',
      id: nextMakerId(document),
      name: 'Snow',
      visible: true,
      origin: [WIDTH / 2, HEIGHT / 2],
      preset: 'snow-2',
    } as const
    document.layers.push({
      ...particle,
      origin: [...particle.origin],
      overrides: { count: 1, rate: 1, size: 1, speed: 1, lifetime: 1, alpha: 1, color: '1 1 1' },
    })
    expect(scene(document).objects[1]).not.toHaveProperty('instanceoverride')

    const numbers = { count: 2, rate: 0.5, size: 3, speed: 0, lifetime: 1.5, alpha: 0.75 }
    document.layers[1] = {
      ...particle,
      origin: [...particle.origin],
      overrides: { ...numbers, color: '1 0.5 0' },
    }
    expect(scene(document).objects[1].instanceoverride).toEqual({
      ...numbers,
      colorn: '1.00000 0.50000 0.00000',
    })
  })

  it('writes changed scene options, and bound ones as user values', () => {
    const document: MakerDocument = {
      ...newDocument('scene', WIDTH, HEIGHT),
      scene: {
        values: { bloom: true, clearcolor: '1 0 0' },
        bindings: { clearcolor: 'background' },
      },
      properties: [{ name: 'background', text: 'Background', type: 'color', value: '1 0 0' }],
    }
    expect(scene(document).general).toMatchObject({
      bloom: true,
      clearcolor: { user: 'background', value: '1.00000 0.00000 0.00000' },
    })
  })

  it('writes effect texture overrides into pass textures and switches on mask combos', () => {
    const document = newDocument('masked', WIDTH, HEIGHT)
    const [layer] = document.layers
    if (layer.kind !== 'image') throw new Error('expected an image layer')
    layer.effects.push(
      {
        id: nextMakerId(document),
        effect: 'waterripple',
        visible: true,
        values: { texture_1: 'ripple_mask' },
      },
      {
        id: 25,
        effect: 'iris',
        visible: true,
        values: { texture_1: 'eye_mask', BACKGROUND: true, color: '1 0 0' },
      },
    )

    const [ripple, iris] = scene(document).objects[0].effects
    expect(ripple.passes[0]).toMatchObject({
      combos: { MASK: 1 },
      textures: [null, 'ripple_mask', 'effects/waterripplenormal'],
    })
    expect(iris.passes[0]).toMatchObject({
      combos: { BACKGROUND: 1, MASK: 1 },
      constantshadervalues: { color: '1 0 0' },
      textures: [null, 'eye_mask'],
    })
  })

  it('writes a group, and the layers in it relative to it', () => {
    const document = newDocument('group', WIDTH, HEIGHT)
    document.layers.push(
      { kind: 'group', id: 30, name: 'Group', visible: true, origin: [400, 200] },
      {
        kind: 'solid',
        id: 31,
        name: 'Solid color',
        visible: true,
        origin: [500, 300],
        size: [100, 100],
        color: '0 0 1',
        parent: 30,
      },
    )
    const [, group, solid] = scene(document).objects
    expect(group).toEqual({
      disablepropagation: false,
      id: 30,
      name: 'Group',
      origin: '400.00000 160.00000 0.00000',
    })
    expect(solid).toMatchObject({ origin: '100.00000 -100.00000 0.00000', parent: 30 })
  })

  it('writes a composition layer as an image of the compose model, with no model of its own', () => {
    const document = composed(0)
    const [, , red, , composition] = scene(document).objects
    expect(composition).toMatchObject({
      id: 30,
      image: 'models/util/composelayer.json',
      size: '200.00000 200.00000',
    })
    expect(red).toMatchObject({ origin: '-50.00000 20.00000 0.00000', parent: 30 })
    const paths = buildProject(document).files.map((file) => file.path)
    expect(paths.filter((file) => file.startsWith('models/'))).toEqual(['models/background.json'])
  })

  it('writes a sound with its file, how it plays and its volume, and leaves a muted one out', () => {
    const document = newDocument('sound', WIDTH, HEIGHT)
    document.layers.push(sound(true))
    expect(scene(document).objects[1]).toMatchObject({
      sound: ['sounds/rain.ogg'],
      playbackmode: 'loop',
      volume: 0.5,
    })
    document.layers[1] = sound(false)
    expect(scene(document).objects[1].playbackmode).toBe('single')
    document.layers[1] = sound(true, false)
    expect(scene(document).objects).toHaveLength(1)
  })

  it('writes a dropdown and a text box, and the layers they drive', () => {
    const document = newDocument('settings', WIDTH, HEIGHT)
    document.layers.push({
      kind: 'text',
      id: nextMakerId(document),
      name: 'Caption',
      visible: true,
      origin: [320, 180],
      text: 'Good evening',
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 32,
      color: '1 1 1',
      bindings: { text: 'caption', visible: { name: 'choice', condition: '2' } },
    })
    document.layers[0] = {
      ...document.layers[0],
      visible: false,
      bindings: { visible: { name: 'choice', condition: '1' } },
    }
    document.properties.push(
      {
        name: 'choice',
        text: 'Choice',
        type: 'combo',
        value: '2',
        options: [
          { label: 'Picture', value: '1' },
          { label: 'Caption', value: '2' },
        ],
      },
      { name: 'caption', text: 'Caption', type: 'textinput', value: 'Good evening' },
    )
    const build = buildProject(document)
    const project = JSON.parse(build.files.find((file) => file.path === 'project.json')?.data ?? '')
    expect(project.general.properties).toMatchObject({
      choice: { type: 'combo', value: '2', options: [{ label: 'Picture', value: '1' }, {}] },
      caption: { type: 'textinput', value: 'Good evening' },
    })
    const [picture, caption] = scene(document).objects
    // Hidden in the editor, the picture stays hidden whichever choice is picked
    expect(picture.visible).toBe(false)
    expect(caption).toMatchObject({
      text: { user: 'caption', value: 'Good\tevening' },
      visible: { user: { name: 'choice', condition: '2' }, value: true },
    })
  })

  it('gives edits that can be shown live the same shape, and any other a new one', () => {
    const document = rippling()
    document.layers.push(...composed(0).layers.slice(2))
    const { shape, values } = bindDocument(document)
    const edited = (edit: (layers: any[]) => void) => {
      const copy = structuredClone(document)
      edit(copy.layers)
      return bindDocument(copy)
    }
    for (const edit of [
      ([picture]: any[]) => (picture.rotation = 30),
      ([picture]: any[]) => (picture.effects[0].values.ripplestrength = 0.1),
      ([, solid]: any[]) => Object.assign(solid, { origin: [10, 20], color: '0 1 0' }),
    ]) {
      expect(edited(edit).shape).toBe(shape)
      expect(edited(edit).values).not.toBe(values)
    }
    for (const edit of [
      ([picture]: any[]) => (picture.visible = false),
      ([picture]: any[]) => (picture.colorBlendMode = 2),
      ([picture]: any[]) => (picture.effects = []),
      ([, solid]: any[]) => (solid.size = [10, 10]),
      (layers: any[]) => layers.push(layers.shift()),
    ]) {
      expect(edited(edit).shape).not.toBe(shape)
    }
  })

  it('opens a preview without changing its project folder, whose time is its Date Added', async () => {
    const env = createTestEnv()
    try {
      const project = await write('wpx-opened', newDocument('opened', WIDTH, HEIGHT))
      const added = new Date('2024-01-01')
      await fs.utimes(project, added, added)
      const running = `.wallpaperx-preview-${process.ppid}-other-app`
      await fs.mkdir(path.join(scratch, running))
      await fs.mkdir(path.join(scratch, '.wallpaperx-preview-99999999-killed'))

      const preview = await openPreview('wpx-opened')
      const [renderer] = await waitFor(env.liveBackends, (backends) => backends.length > 0)
      const folder = renderer.args.at(-1)!
      expect(path.dirname(folder)).toBe(scratch)
      expect(existsSync(path.join(folder, 'materials/background.tex'))).toBe(true)
      expect(await copies()).toHaveLength(2)
      expect((await fs.stat(project)).mtime).toEqual(added)

      await preview.close()
      await expect.poll(copies).toEqual([running])
      expect((await fs.stat(project)).mtime).toEqual(added)
      await fs.rmdir(path.join(scratch, running))
    } finally {
      env.dispose()
    }
  })

  it('starts one renderer, for the newest request, when an older one is slower', async () => {
    const env = createTestEnv()
    try {
      await write('wpx-raced', newDocument('raced', WIDTH, HEIGHT))
      const slow = Promise.withResolvers<void>()
      const older = requestPreview('wpx-raced', slow.promise)
      const newer = await openPreview('wpx-raced')
      slow.resolve()
      expect((await older).status).toBe(409)
      await waitFor(env.liveBackends, (backends) => backends.length === 1)
      expect(await copies()).toHaveLength(1)
      await newer.close()
      await expect.poll(copies).toEqual([])
    } finally {
      env.dispose()
    }
  })

  it.skipIf(!canRender)(
    'renders a project with two effects to a frame that shows them',
    async () => {
      const plain = newDocument('plain', WIDTH, HEIGHT)
      const baseline = await render('plain', plain)

      const document = newDocument('effects', WIDTH, HEIGHT)
      const [layer] = document.layers
      if (layer.kind !== 'image') throw new Error('expected an image layer')
      layer.effects.push({
        id: nextMakerId(document),
        effect: 'waterripple',
        visible: true,
        values: { ripplestrength: 0.4 },
      })
      layer.effects.push({
        id: nextMakerId(document),
        effect: 'blur',
        visible: true,
        values: { scale: '2 2' },
      })
      const effects = await render('effects', document)

      // The effects' own files came over from the Wallpaper Engine assets
      for (const file of [
        'effects/waterripple/effect.json',
        'materials/effects/waterripplenormal.tex',
        'shaders/effects/blur_gaussian.frag',
      ]) {
        expect(existsSync(path.join(effects.projectDir, file)), file).toBe(true)
      }

      expect(effects.pixels.width).toBe(WIDTH)
      expect(effects.pixels.height).toBe(HEIGHT)
      // A blank or failed render is a single colour
      expect(distinctColors(baseline.pixels)).toBeGreaterThan(1000)
      expect(distinctColors(effects.pixels)).toBeGreaterThan(1000)
      expect(differingShare(baseline.pixels, effects.pixels)).toBeGreaterThan(0.1)
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'draws a composition layer’s layers into it, blurred together and cut to its size',
    async () => {
      const plain = await render('composed', composed(0), true)
      expect(at(plain, 270, 115)).toEqual([255, 0, 0])
      expect(at(plain, 270, 215)).toEqual([0, 0, 0])
      expect(at(plain, 400, 180)).toEqual([0, 0, 255])
      const pastLayerEdge = 435
      expect(at(plain, pastLayerEdge, 180)).toEqual([0, 0, 0])
      expect(at(plain, 324, 180)).toEqual([0, 0, 0])
      expect(at(plain, 346, 180)).toEqual([0, 0, 0])

      const blurred = composed(0)
      const layer = blurred.layers[4]
      if (layer.kind !== 'image') throw new Error('expected the composition layer')
      layer.effects.push({ id: 40, effect: 'blur', visible: true, values: { scale: '4 4' } })
      const soft = await render('composed-blurred', blurred, true)
      expect(at(soft, 324, 180)[0]).toBeGreaterThan(10)
      expect(at(soft, 346, 180)[2]).toBeGreaterThan(10)
      expect(at(soft, pastLayerEdge, 180)).toEqual([0, 0, 0])

      const moved = await render('composed-moved', composed(100), true)
      expect(at(moved, 270, 180)).toEqual([0, 0, 0])
      expect(at(moved, 370, 180)).toEqual([255, 0, 0])
      expect(at(moved, 500, 180)).toEqual([0, 0, 255])
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'renders the same frame off screen, and exits on its own once it is written',
    async () => {
      const windowed = await render('windowed', rippling())
      const started = Date.now()
      const offscreen = await render('offscreen', rippling(), true)
      expect(Date.now() - started).toBeLessThan(10_000)
      expect(offscreen.pixels.width).toBe(WIDTH)
      expect(distinctColors(offscreen.pixels)).toBeGreaterThan(1000)
      // The ripple moves with time, so two captures are close but not identical
      expect(differingShare(windowed.pixels, offscreen.pixels, 48)).toBeLessThan(0.05)
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'streams moving frames until the stream is cancelled, which stops the renderer',
    async () => {
      const projectDir = await write('streamed', rippling())
      const stream = streamProject({ projectDir, assetsDir, width: WIDTH, height: HEIGHT, fps: 30 })
      const reader = stream.getReader()
      const frameBytes = 16 + WIDTH * HEIGHT * 4
      const frames: Buffer[] = []
      let pending = Buffer.alloc(0)
      while (frames.length < 10) {
        const { done, value } = await reader.read()
        if (done) throw new Error('the stream ended early')
        pending = Buffer.concat([pending, value])
        while (pending.length >= frameBytes) {
          frames.push(pending.subarray(0, frameBytes))
          pending = pending.subarray(frameBytes)
        }
      }
      for (const [number, frame] of frames.entries()) {
        expect(frame.subarray(0, 4).toString()).toBe('LWEF')
        expect([frame.readUInt32LE(4), frame.readUInt32LE(8)]).toEqual([WIDTH, HEIGHT])
        expect(frame.readUInt32LE(12)).toBe(number)
      }
      // Water Ripple moves, so the last frame differs from the first
      expect(frames[0].subarray(16).equals(frames[9].subarray(16))).toBe(false)
      expect(await renderersOf(projectDir)).toHaveLength(1)

      await reader.cancel()
      expect(await renderersOf(projectDir)).toHaveLength(0)
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'sends a frame equal to the last one only three times a second',
    async () => {
      const projectDir = await write('still', newDocument('still', WIDTH, HEIGHT))
      const stream = streamProject({ projectDir, assetsDir, width: WIDTH, height: HEIGHT, fps: 30 })
      const reader = stream.getReader()
      const frames: Buffer[] = []
      while (frames.length < 5) {
        const { done, value } = await reader.read()
        if (done) throw new Error('the stream ended early')
        frames.push(Buffer.from(value))
      }
      await reader.cancel()
      const [, , ...still] = frames
      expect(still.map((frame) => frame.readUInt32LE(12) - still[0].readUInt32LE(12))).toEqual([
        0, 10, 20,
      ])
      expect(still[2].subarray(16).equals(still[0].subarray(16))).toBe(true)
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'shows an edit in the running preview as a fresh start would draw it',
    async () => {
      await write('wpx-live', composed(0))
      const preview = await openPreview('wpx-live')
      const before = await preview.next()
      expect(await copies()).toHaveLength(1)
      const [renderer] = await renderersOf(scratch)
      const edited = composed(100)
      await expect.poll(() => showInPreview('wpx-live', edited)).toBe(true)
      let live = await preview.next()
      while (live.equals(before)) live = await preview.next()
      expect(await renderersOf(scratch)).toEqual([renderer])
      await preview.close()
      await expect.poll(copies).toEqual([])

      await write('wpx-live', edited)
      const fresh = await openPreview('wpx-live')
      expect(live.equals(await fresh.next())).toBe(true)
      await fresh.close()
    },
    60_000,
  )
})
