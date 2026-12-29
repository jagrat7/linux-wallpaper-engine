import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import {
  MAKER_FONTS,
  MAKER_LIGHT_SHAPES,
  MAKER_PARTICLE_PRESETS,
  makerPreviewUrl,
  nextMakerId,
  type MakerAnimation,
  type MakerBone,
  type MakerDocument,
  type MakerLayer,
  type ScriptConsole,
} from '@wallpaperx/contracts/maker'
import { puppetMdl, squareMdl, writeMaterial, writeModelFile } from '#test/helpers/models'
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
import { readMdl } from './mdl'
import { skeletonModel } from './skeleton'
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
  (await hostCommandExists('lovely'))

// A renderer with the off-screen mode (dev/re/patches/portghost-headless.patch)
const help = canRender
  ? await hostExecFileAsync('lovely', ['--help']).then(
      ({ stdout }) => stdout,
      () => '',
    )
  : ''
const canStream = /\s--headless\s/.test(help) && /\s--frame-stream\s/.test(help)
const canAnimateModels = canStream && /\s--check-model\s/.test(help)

const WIDTH = 640
const HEIGHT = 360
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-test-'))
const projects = path.join(scratch, 'projects')

afterAll(async () => {
  await fs.rm(scratch, { recursive: true, force: true })
})

const scene = (document: MakerDocument, format: Parameters<typeof buildProject>[2] = 'linux') => {
  const file = buildProject(document, undefined, format).files.find(
    (entry) => entry.path === 'scene.json',
  )
  return JSON.parse(String(file?.data ?? '{}'))
}

async function render(name: string, document: MakerDocument, headless = false) {
  const projectDir = await write(name, document)
  const png = await renderProject({ projectDir, assetsDir, width: WIDTH, height: HEIGHT, headless })
  return { projectDir, pixels: decodePng(png) }
}

async function write(
  name: string,
  document: MakerDocument,
  format: Parameters<typeof buildProject>[2] = 'linux',
) {
  const projectDir = path.join(projects, name)
  await writeProject(projectDir, buildProject(document, undefined, format), assetsDir)
  await fs.mkdir(path.join(projectDir, 'materials'), { recursive: true })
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

const tiltedDocument = (perspective: boolean): MakerDocument => {
  const document = newDocument('tilted', WIDTH, HEIGHT)
  Object.assign(document.layers[0], { size: [200, 120], tiltY: 60, perspective })
  return { ...document, scene: { values: { clearcolor: '0 0 0' } } }
}

const captionLayer = (turn: Partial<MakerLayer>): MakerLayer => ({
  kind: 'text',
  id: 22,
  name: 'Caption',
  visible: true,
  origin: [WIDTH / 2, HEIGHT / 2],
  text: 'HHHHHH',
  font: MAKER_FONTS[0].value,
  pointSize: 20,
  color: '1 1 1',
  ...(turn as object),
})

/** The lit area of a frame on black, and how tall it is at its left and right ends. */
const lit = ({ pixels }: { pixels: ReturnType<typeof decodePng> }) => {
  const columns = [...Array(WIDTH).keys()]
    .map((x) => {
      const rows = [...Array(HEIGHT).keys()].filter((y) => pixels.rgba[(y * WIDTH + x) * 4] > 100)
      return rows.length === 0 ? null : { x, height: rows.at(-1)! - rows[0] + 1 }
    })
    .filter((column) => column !== null)
  const [first, last] = [columns[0], columns.at(-1)!]
  return { left: first.x, width: last.x - first.x + 1, near: first.height, far: last.height }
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

const requestPreview = (id: string, ready: Promise<unknown> = Promise.resolve(), steady = false) =>
  makerPreviewResponse(new Request(makerPreviewUrl(id, 1, steady)), async () => {
    await ready
    return {
      install: { root: projects, assetsDir },
      canRender: true,
      canStream: true,
      canEditLive: true,
      canAnimateModels,
      canWrapLoop: help.includes('wraploop'),
      canAnimateLayers: help.includes('layer-keyframes'),
      canDrawParticles: help.includes('particle-elements'),
      canReportShaders: help.includes('shader-errors'),
      canBlendMaterials: help.includes('material-blending'),
      canRunEvents: help.includes('animation-events'),
      videoFormats: null,
      canPlayWeb: help.includes('local-web'),
      canPlayMedia: help.includes('scene-media'),
      canDrawSpace: help.includes('camera-layers'),
      canPlayMotion: help.includes('state-machines'),
      canUsePaths: help.includes('paths'),
      canUseSceneApi: help.includes('scene-script'),
      canShareAnimations: help.includes('global-animations'),
      canRigPuppets: help.includes('puppet-rigs'),
      projects: [],
    }
  })

async function openPreview(id: string) {
  const reader = (await requestPreview(id)).body!.getReader()
  const next = async () => Buffer.from((await reader.read()).value!).subarray(16)
  return { next, close: () => reader.cancel() }
}

const sceneGeneral = async (dir: string) =>
  JSON.parse(await fs.readFile(path.join(dir, 'scene.json'), 'utf8')).general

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

const caption = (
  id: number,
  scripts?: Record<string, string>,
  text = 'big blue sky',
): MakerLayer => ({
  kind: 'text',
  id,
  name: 'Caption',
  visible: true,
  origin: [WIDTH / 2, HEIGHT / 2],
  color: '1 1 1',
  font: 'fonts/RobotoMono-Regular.ttf',
  pointSize: 48,
  text,
  scripts,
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

/** What every kind of layer has. */
const base = (id: number) => ({
  id,
  name: 'Layer',
  visible: true,
  origin: [WIDTH / 2, HEIGHT / 2] as [number, number],
})

/** Plays a draft as the script editor does, up to its second frame. */
async function testScripts(id: string, document: MakerDocument) {
  const url = `maker-preview://project/${id}?v=1&test=${id}`
  const snapshot = async () => ({
    install: { root: projects, assetsDir },
    canRender: true,
    canStream: true,
    canEditLive: true,
    canAnimateModels: false,
    canWrapLoop: false,
    canAnimateLayers: false,
    canDrawParticles: false,
    canReportShaders: help.includes('shader-errors'),
    canBlendMaterials: help.includes('material-blending'),
    canRunEvents: false,
    videoFormats: null,
    canPlayWeb: false,
    canPlayMedia: false,
    canDrawSpace: false,
    canPlayMotion: false,
    canUsePaths: false,
    canUseSceneApi: false,
    canShareAnimations: false,
    canRigPuppets: false,
    projects: [],
  })
  const response = await makerPreviewResponse(
    new Request(`${url}&session=1&draft`, { method: 'POST', body: JSON.stringify({ document }) }),
    snapshot,
  )
  const reader = response.body!.getReader()
  await reader.read()
  await reader.read()
  return {
    console: async (): Promise<ScriptConsole> =>
      (await makerPreviewResponse(new Request(`${url}&console`), snapshot)).json(),
    close: () => reader.cancel(),
  }
}

describe('scene project generator', () => {
  const pathScene = (): MakerDocument => ({
    ...newDocument('traversal', WIDTH, HEIGHT, null),
    scene: { values: { clearcolor: '0 0 0' } },
    layers: [
      {
        kind: 'path',
        id: 17,
        name: 'Path',
        origin: [100, 180],
        visible: true,
        closed: false,
        quality: 1,
        points: [
          { id: 1, mode: 'Auto', position: [0, 0] },
          { id: 2, mode: 'Mirror', position: [440, 0], incoming: [-100, 0], outgoing: [100, 0] },
        ],
      },
      {
        kind: 'solid',
        id: 18,
        name: 'Ball',
        origin: [20, 50],
        size: [50, 30],
        color: '1 0 0',
        visible: true,
        follow: { source: 17, progress: 0, align: true },
        tracks: {
          'pathprogress.0': [
            { frame: 0, value: 0, linear: true },
            { frame: 30, value: 1, linear: true },
          ],
        },
        animations: { pathprogress: { timing: { mode: 'mirror', fps: 30, length: 30 } } },
      },
    ],
  })

  it('keeps the native path editable and bakes a follower into Linux channels only on export', () => {
    const document = pathScene()
    const before = structuredClone(document)
    const [path, ball] = scene(document).objects
    expect(path).toMatchObject({
      pathquality: 1,
      path: {
        closed: false,
        points: [
          { id: 1, mode: 0, position: '0.00000 0.00000 0.00000' },
          { id: 2, mode: 1, incoming: '-100.00000 0.00000 0.00000' },
        ],
      },
    })
    expect(ball.origin.animation.options).toMatchObject({ mode: 'mirror', length: 30 })
    expect(ball.origin.animation.c0[15].value).toBeCloseTo(320, 0)
    expect(ball.origin.animation.c0[30].value).toBeCloseTo(540)
    expect(ball.angles.animation.c2[15].value).toBeCloseTo(0)
    const native = buildProject(document, undefined, 'native').files.find(
      (file) => file.path === 'scene.json',
    )
    expect(JSON.parse(String(native?.data)).objects[1]).toMatchObject({
      pathsource: 17,
      pathalign: true,
      pathfollow: true,
      origin: '0.00000 0.00000 0.00000',
      pathprogress: {
        animation: {
          options: { mode: 'mirror' },
          c0: [
            { frame: 0, value: 0, front: { enabled: false } },
            { frame: 30, value: 1, back: { enabled: false } },
          ],
        },
      },
    })
    expect(document).toEqual(before)
  })

  it.skipIf(!canStream)(
    'seeks a path follower out and back on the live renderer',
    async () => {
      const document = pathScene()
      await write('wpx-traversal', document)
      const reader = await openPreview('wpx-traversal')
      const red = async (x: number) => (await reader.next())[(WIDTH * 180 + x) * 4]
      try {
        expect(await red(100)).toBeGreaterThan(200)
        for (const [frame, x] of [
          [15, 320],
          [30, 540],
          [45, 320],
          [60, 100],
        ]) {
          await expect.poll(() => showInPreview('wpx-traversal', document, frame)).toBe(true)
          await expect.poll(() => red(x)).toBeGreaterThan(200)
        }
      } finally {
        await reader.close()
      }
      // A saved project plays the baked animation without any editor binding.
      const playback = streamProject({
        projectDir: path.join(projects, 'wpx-traversal'),
        assetsDir,
        width: WIDTH,
        height: HEIGHT,
        fps: 30,
      }).getReader()
      try {
        await expect
          .poll(
            async () => {
              const { value } = await playback.read()
              return value?.[16 + (WIDTH * 180 + 320) * 4]
            },
            { interval: 10, timeout: 6000 },
          )
          .toBeGreaterThan(200)
      } finally {
        await playback.cancel()
      }
    },
    30000,
  )

  it('leaves the traversal to a renderer that follows paths, and tells it how a layer bends', () => {
    const document = pathScene()
    const [path, ball] = document.layers
    if (path.kind !== 'path' || ball.kind !== 'solid') throw new Error('expected a path and solid')
    const timing = { mode: 'loop' as const, fps: 30, length: 60 }
    const bent = structuredClone<MakerDocument>({
      ...document,
      layers: [
        {
          ...path,
          tracks: { 'point1_position.1': [{ frame: 0, value: 40 }] },
          animations: { point1_position: { timing } },
        },
        { ...ball, follow: { ...ball.follow!, offset: [0, 25] } },
        {
          ...ball,
          id: 19,
          follow: undefined,
          tracks: undefined,
          animations: undefined,
          bend: { source: 17, mode: 'reveal', progress: 0.25, width: 12, feather: 4 },
        },
      ],
    })
    const [saved, follower, ribbon] = scene(bent, 'paths').objects
    expect(follower).toMatchObject({
      pathsource: 17,
      pathfollow: true,
      origin: '0.00000 -25.00000 0.00000',
      pathprogress: { animation: { c0: [{ value: 0 }, { value: 1 }] } },
    })
    expect(saved.path.points[0].position.animation.c1[0].value).toBe(-40)
    expect(ribbon).toMatchObject({
      pathdeform: true,
      pathdeformsource: 17,
      pathdeformmode: 2,
      pathdeformprogress: 0.25,
      pathdeformwidth: 12,
      pathdeformfeather: 4,
    })
    // An older renderer gets the whole traversal, offset included, as keys
    expect(scene(bent).objects[1].origin.animation.c0).toHaveLength(31)
    expect(scene(bent).objects[1].pathsource).toBeUndefined()
  })

  it.skipIf(!canStream || !help.includes('paths'))(
    'plays a path itself just as it plays the baked one',
    async () => {
      const [path, ball] = pathScene().layers
      if (path.kind !== 'path' || ball.kind !== 'solid')
        throw new Error('expected a path and solid')
      const layers: MakerLayer[] = [
        { ...path, rotation: 20, scale: [0.8, 1.3] },
        // Slow enough that a frame's difference in when each capture lands moves it under a pixel
        {
          ...ball,
          follow: { ...ball.follow!, offset: [10, 20] },
          animations: { pathprogress: { timing: { mode: 'single', fps: 30, length: 9000 } } },
        },
      ]
      const document = { ...pathScene(), layers }
      const middle = async (format: 'linux' | 'paths') => {
        const projectDir = await write(`wpx-agree-${format}`, document, format)
        const png = await renderProject({
          projectDir,
          assetsDir,
          width: WIDTH,
          height: HEIGHT,
          headless: true,
        })
        const { rgba: data } = decodePng(png)
        let count = 0,
          x = 0,
          y = 0
        for (let i = 0; i < WIDTH * HEIGHT; i++) {
          if (data[i * 4] < 200 || data[i * 4 + 1] > 60) continue
          count++
          x += i % WIDTH
          y += Math.floor(i / WIDTH)
        }
        return { count, x: x / count, y: y / count }
      }
      const [baked, own] = [await middle('linux'), await middle('paths')]
      expect(baked.count).toBeGreaterThan(500)
      expect(own.x).toBeCloseTo(baked.x, 0)
      expect(own.y).toBeCloseTo(baked.y, 0)
      expect(Math.abs(own.count - baked.count)).toBeLessThan(40)
    },
    30000,
  )

  it.skipIf(!canStream || !help.includes('scene-script'))(
    'makes layers from a script, with a value the user sets, and moves two on one clock',
    async () => {
      const timing = { mode: 'timeofday' as const, fps: 30, length: 60 }
      const solid = (id: number, x: number, y: number, extra: object): MakerLayer => ({
        kind: 'solid',
        id,
        name: `Solid ${id}`,
        visible: true,
        origin: [x, y],
        size: [40, 40],
        color: '1 0 0',
        ...extra,
      })
      const script = `
        export var scriptProperties = createScriptProperties()
          .addSlider({ name: 'green', label: 'Green', value: 0, min: 0, max: 1 }).finish()
        export function init(value) {
          const made = thisScene.createLayer({ image: 'models/util/solidlayer.json', size: '60 60' })
          made.origin = new Vec3(320, 180, 0)
          made.color = new Vec3(0, scriptProperties.green, 0)
          return value
        }`
      // Away from the middle at any time of the day, so only where the clock puts it says it moved
      const shared = {
        tracks: { 'origin.0': [0, 60].map((frame) => ({ frame, value: 600, linear: true })) },
        animations: { origin: { timing, shared: 1 } },
      }
      const document: MakerDocument = {
        ...newDocument('scripted', WIDTH, HEIGHT, null),
        scene: { values: { clearcolor: '0 0 0' } },
        sharedAnimations: [{ id: 1, name: 'Day', timing }],
        properties: [
          { name: 'green', text: 'Green', type: 'slider', value: '1', min: 0, max: 1, step: 0.1 },
        ],
        layers: [
          solid(17, 50, 50, {
            scripts: { alpha: script },
            scriptProperties: { alpha: { green: 0 } },
            scriptBindings: { alpha: { green: 'green' } },
          }),
          solid(18, 100, 100, shared),
          solid(19, 100, 300, shared),
        ],
      }
      const { pixels } = await render('wpx-scripted', document, true)
      const at = (x: number, y: number) => [
        ...pixels.rgba.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3),
      ]
      expect(at(320, 180)).toEqual([0, 255, 0])
      expect([at(600, 100), at(600, 300)]).toEqual([
        [255, 0, 0],
        [255, 0, 0],
      ])
    },
    30000,
  )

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

  it.skipIf(!canStream)(
    'isolates a SceneScript test and reports the failing property',
    async () => {
      const document = rippling()
      const dir = await write('wpx-scripts', document)
      const saved = () =>
        Promise.all(
          ['maker.json', 'scene.json', 'project.json'].map((name) =>
            fs.readFile(path.join(dir, name), 'utf8'),
          ),
        )
      const before = await saved()
      const [layer] = document.layers
      if (layer.kind !== 'image') throw new Error('expected an image')
      const [effect] = layer.effects
      document.layers[0] = {
        ...layer,
        scripts: { alpha: 'export function broken(' },
        effects: [
          {
            ...effect,
            scripts: {
              ripplestrength:
                'localStorage.set("draft", true); export function update(){ throw new Error("bad ripple") }',
            },
          },
        ],
      }
      // Both callbacks share QuickJS globals, but each must see its own layer every frame.
      for (const id of [40, 41]) {
        document.layers.push({
          ...layer,
          id,
          origin: [id, 100],
          effects: [],
          scripts: {
            alpha: `export function update(value) {
            if (thisLayer.origin.x !== ${id}) throw new Error("wrong layer")
            return value
          }`,
          },
        })
      }
      const { console: output, close } = await testScripts('wpx-scripts', document)
      try {
        expect((await output()).errors).toEqual({
          [`alpha_${layer.id}`]: expect.stringContaining('SyntaxError'),
          [`effect_${effect.id}_0_ripplestrength_${layer.id}`]:
            expect.stringContaining('bad ripple'),
        })
        expect(await saved()).toEqual(before)
        const [copy] = await copies()
        const storage = path.join(scratch, copy, '.local/share/lwe/storage')
        expect(await fs.readdir(storage)).toHaveLength(1)
      } finally {
        await close()
      }
      await expect.poll(copies).toHaveLength(0)
    },
    30000,
  )

  it.skipIf(!canStream)(
    'reports timer, caption and return type errors on their own property',
    async () => {
      const document = newDocument('script errors', WIDTH, HEIGHT)
      const [picture] = document.layers
      const scripted = (id: number, scripts: Record<string, string>): MakerLayer => ({
        ...picture,
        id,
        scripts,
      })
      const later = (id: number) => `
        export function init() {
          engine.setTimeout(() => {
            if (thisLayer.origin.x !== ${id}) throw new Error('wrong layer')
            throw new Error('late ${id}')
          }, 1)
        }`
      document.layers.splice(
        0,
        1,
        { ...scripted(40, { visible: later(40) }), origin: [40, 100] },
        { ...scripted(41, { visible: later(41) }), origin: [41, 100] },
        scripted(42, { alpha: 'export function update() { return "abc" }' }),
        scripted(43, { alpha: 'export function update() { return {} }' }),
        scripted(44, { scale: 'export function update() { return 1 }' }),
        caption(45, {
          text: 'export function update() { throw new Error("bad caption") }',
          color: 'export const update = () => new Vec3(1, 0, 0)',
        }),
      )
      await write('wpx-script-errors', document)
      const { console: output, close } = await testScripts('wpx-script-errors', document)
      try {
        await expect
          .poll(async () => (await output()).errors)
          .toEqual({
            visible_40: expect.stringContaining('late 40'),
            visible_41: expect.stringContaining('late 41'),
            alpha_42: expect.stringContaining('wrong type'),
            alpha_43: expect.stringContaining('left unchanged'),
            text_45: expect.stringContaining('bad caption'),
          })
      } finally {
        await close()
      }
    },
    30000,
  )

  it.skipIf(!canStream)(
    'draws what a caption script writes, with the whole script API',
    async () => {
      const draw = async (
        name: string,
        scripts?: Record<string, string>,
        text = 'big blue sky',
      ) => {
        const document = newDocument('caption', WIDTH, HEIGHT)
        Object.assign(document.layers[0], { visible: false })
        document.layers.push(caption(nextMakerId(document), scripts, text))
        return (await render(name, document, true)).pixels
      }
      const [plain, returned, assigned, red] = await Promise.all([
        draw('caption-plain'),
        draw(
          'caption-returned',
          {
            text: `
              import * as WEMath from 'WEMath'
              export const scriptProperties = createScriptProperties()
                .addText({ name: 'word', label: 'Word', value: 'blue' })
                .finish()
              export function init(value) {
                if (engine.runtime === undefined || !WEMath) return 'broken'
                const [first, last] = value.split(' ')
                return [first, scriptProperties.word, last].join(' ')
              }`,
          },
          'big sky',
        ),
        draw(
          'caption-assigned',
          { text: 'export function update() { thisLayer.text = "big blue sky" }' },
          'other',
        ),
        draw('caption-red', {
          color: 'export const update = () => new Vec3(1, 0, 0)',
        }),
      ])
      expect(distinctColors(plain)).toBeGreaterThan(4)
      expect(differingShare(plain, returned)).toBe(0)
      expect(differingShare(plain, assigned)).toBe(0)
      const isRed = (_: number, index: number) =>
        index % 4 === 0 && red.rgba[index] > 200 && red.rgba[index + 1] < 50
      expect(red.rgba.some(isRed)).toBe(true)
    },
    30000,
  )

  it('keeps SceneScript defaults, bindings and effect overrides in the scene and live copy', () => {
    const document = rippling()
    const [layer] = document.layers
    if (layer.kind !== 'image') throw new Error('expected a picture')
    const script = 'export function update(value) { return value / 2 }'
    document.properties.push({ name: 'opacity', text: 'Opacity', type: 'slider', value: '1' })
    document.layers[0] = {
      ...layer,
      bindings: { alpha: 'opacity' },
      scripts: { alpha: script, scale: script, color: '  ' },
      effects: [{ ...layer.effects[0], scripts: { ripplestrength: script } }],
    }
    for (const generated of [
      scene(document),
      JSON.parse(bindDocument(document).files['scene.json']),
    ]) {
      const [object] = generated.objects
      expect(object.alpha).toEqual({ value: 1, user: 'opacity', script })
      expect(object.scale).toEqual({ value: '1.00000 1.00000 1.00000', script })
      expect(object.effects[0].passes[0].constantshadervalues.ripplestrength).toEqual({
        value: 0.4,
        script,
      })
    }
    expect(scene(document).objects[0]).not.toHaveProperty('color')
  })

  it.skipIf(!canStream)(
    'renders SceneScript on a layer and a shader constant headlessly',
    async () => {
      const document = rippling()
      const [layer] = document.layers
      if (layer.kind !== 'image') throw new Error('expected a picture')
      const plain = await render('script-base', newDocument('base', WIDTH, HEIGHT), true)
      const original = await render('script-original', document, true)
      const zero = 'export function update() { return 0 }'
      document.layers[0] = {
        ...layer,
        effects: [{ ...layer.effects[0], scripts: { ripplestrength: zero } }],
      }
      const flat = await render('script-effect', document, true)
      expect(differingShare(plain.pixels, original.pixels)).toBeGreaterThan(0.1)
      expect(differingShare(plain.pixels, flat.pixels)).toBeLessThan(0.05)
      document.layers[0] = { ...layer, scripts: { alpha: zero } }
      const hidden = await render('script-hidden', document, true)
      expect(distinctColors(hidden.pixels)).toBeLessThan(4)
      // The renderer also takes opacity and scale on captions and solid colors
      const [scripts] = document.layers.map((entry) => entry.scripts)
      document.layers.push(
        caption(50, scripts),
        { ...composed(0).layers[1], id: 51, scripts },
        { ...caption(52), scripts: { scale: 'export const update = () => new Vec3(0, 0, 0)' } },
        { ...caption(53), scripts: { pointsize: 'export const update = () => 1' } },
      )
      const all = await render('script-all-hidden', document, true)
      // A caption at size 1 still draws a few dots
      expect(differingShare(hidden.pixels, all.pixels)).toBeLessThan(0.001)
    },
    30000,
  )

  it('reads the script declarations from the install, and gives none without one', async () => {
    const root = path.join(scratch, 'install')
    const declarations = path.join(root, 'ui/dist/monaco/autocomplete')
    const read = async (install: { root: string; assetsDir: string } | null) => {
      const request = new Request('maker-preview://project/api?declarations')
      const response = await makerPreviewResponse(request, async () => ({
        install,
        canRender: false,
        canStream: false,
        canEditLive: false,
        canAnimateModels: false,
        canWrapLoop: false,
        canAnimateLayers: false,
        canDrawParticles: false,
        canReportShaders: help.includes('shader-errors'),
        canBlendMaterials: help.includes('material-blending'),
        canRunEvents: false,
        videoFormats: null,
        canPlayWeb: false,
        canPlayMedia: false,
        canDrawSpace: false,
        canPlayMotion: false,
        canUsePaths: false,
        canUseSceneApi: false,
        canShareAnimations: false,
        canRigPuppets: false,
        projects: [],
      }))
      return response.text()
    }
    const install = { root, assetsDir: path.join(root, 'assets') }
    expect(await read(null)).toBe('')
    expect(await read(install)).toBe('')
    await fs.mkdir(declarations, { recursive: true })
    await fs.writeFile(
      path.join(declarations, 'lib.sceneScript.d.ts'),
      'declare let engine: IEngine',
    )
    expect(await read(install)).toBe('declare let engine: IEngine')
  })

  it('writes scripts on particles, sounds, groups, effects and the scene, with their settings', () => {
    const document = rippling()
    const script = 'export function update(value) { return value }'
    const scripts = (key: string) => ({
      scripts: { [key]: script },
      scriptProperties: { [key]: { speed: 0.5 }, gone: { speed: 1 } },
    })
    const [picture] = document.layers
    if (picture.kind !== 'image') throw new Error('expected a picture')
    Object.assign(picture.effects[0], scripts('visible'))
    Object.assign(document, { scene: { values: {}, ...scripts('clearcolor') } })
    document.layers.push(
      { ...sound(true), ...scripts('volume') },
      { ...base(40), kind: 'group', ...scripts('angles') },
      {
        ...base(41),
        kind: 'particle',
        preset: MAKER_PARTICLE_PRESETS[0].id,
        overrides: { rate: 2 },
        scripts: { rate: script, colorn: script },
      },
    )
    const { general, objects } = scene(document)
    const attached = { script, scriptproperties: { speed: 0.5 } }
    expect(general.clearcolor).toEqual({ value: expect.any(String), ...attached })
    expect(objects[0].effects[0].visible).toEqual({ value: true, ...attached })
    expect(objects[1].volume).toEqual({ value: 0.5, ...attached })
    expect(objects[2].angles).toEqual({ value: '0.00000 0.00000 0.00000', ...attached })
    expect(objects[3].instanceoverride).toEqual({
      rate: { value: 2, script },
      colorn: { value: '1.00000 1.00000 1.00000', script },
    })
    expect(objects[3]).not.toHaveProperty('rate')
  })

  it.skipIf(!canStream)(
    'draws what scripts do to effect visibility, groups and the scene',
    async () => {
      const returns = (value: string) => `export function update() { return ${value} }`
      const picture = (effect?: { visible: boolean; script?: string }) => {
        const document = newDocument('tinted', WIDTH, HEIGHT)
        const [layer] = document.layers
        if (layer.kind !== 'image') throw new Error('expected a picture')
        if (effect) {
          layer.effects.push({
            id: 19,
            effect: 'tint',
            visible: effect.visible,
            values: {},
            ...(effect.script && { scripts: { visible: effect.script } }),
          })
        }
        return document
      }
      const plain = await render('visible-plain', picture(), true)
      const tinted = await render('visible-tint', picture({ visible: true }), true)
      expect(differingShare(plain.pixels, tinted.pixels)).toBeGreaterThan(0.1)
      const off = picture({ visible: true, script: returns('false') })
      const on = picture({ visible: false, script: returns('true') })
      const { pixels: turnedOff } = await render('visible-off', off, true)
      const { pixels: turnedOn } = await render('visible-on', on, true)
      expect(differingShare(plain.pixels, turnedOff)).toBe(0)
      expect(differingShare(tinted.pixels, turnedOn)).toBe(0)

      // A layer hidden at first, and one whose effect changes while it is hidden
      const after = (frames: number) =>
        `let n = 0; export function update() { return n++ > ${frames} }`
      const late = picture()
      Object.assign(late.layers[0], { visible: false, scripts: { visible: after(3) } })
      const { pixels: shown } = await render('visible-late', late, true)
      expect(differingShare(plain.pixels, shown)).toBe(0)
      const both = picture({ visible: false, script: after(2) })
      Object.assign(both.layers[0], {
        scripts: { visible: 'let n = 0; export function update() { return n++ < 1 || n > 4 }' },
      })
      const { pixels: back } = await render('visible-back', both, true)
      expect(differingShare(tinted.pixels, back)).toBe(0)

      // A red square in a group at the centre, over a scripted clear color
      const grouped = async (name: string, scripts: Record<string, string>) => {
        const document = newDocument(name, WIDTH, HEIGHT)
        // The project's own picture stays, hidden, so its files are written
        Object.assign(document.layers[0], { visible: false })
        document.layers.push(
          { ...base(30), kind: 'group', origin: [320, 180], scripts },
          {
            ...base(31),
            kind: 'solid',
            parent: 30,
            origin: [420, 180],
            size: [60, 60],
            color: '1 0 0',
          },
        )
        Object.assign(document, {
          scene: { values: {}, scripts: { clearcolor: returns('new Vec3(0, 0, 1)') } },
        })
        return render(name, document, true)
      }
      const still = await grouped('group-still', {})
      expect([at(still, 420, 180), at(still, 320, 80)]).toEqual([
        [255, 0, 0],
        [0, 0, 255],
      ])
      // Degrees, counted anticlockwise
      const turned = await grouped('group-turned', { angles: returns('new Vec3(0, 0, 90)') })
      expect([at(turned, 420, 180), at(turned, 320, 80)]).toEqual([
        [0, 0, 255],
        [255, 0, 0],
      ])
      const moved = await grouped('group-moved', { origin: returns('new Vec3(120, 180, 0)') })
      expect(at(moved, 220, 180)).toEqual([255, 0, 0])
      const hidden = await grouped('group-hidden', { visible: returns('false') })
      expect(distinctColors(hidden.pixels)).toBe(1)
    },
    60000,
  )

  it.skipIf(!canStream)(
    'drives particle settings from a script',
    async () => {
      const particles = (scripts?: Record<string, string>) => {
        const document = newDocument('particles', WIDTH, HEIGHT)
        Object.assign(document, { scene: { values: { clearcolor: '0 0 0' } } })
        Object.assign(document.layers[0], { visible: false })
        document.layers.push({
          ...base(20),
          kind: 'particle',
          preset: MAKER_PARTICLE_PRESETS[0].id,
          scripts,
        })
        return document
      }
      const seen = await render('particles', particles(), true)
      expect(distinctColors(seen.pixels)).toBeGreaterThan(4)
      const zero = 'export function update() { return 0 }'
      const faded = await render('particles-alpha', particles({ alpha: zero }), true)
      expect(distinctColors(faded.pixels)).toBeLessThan(4)
      const green = 'export function update() { return new Vec3(0, 1, 0) }'
      const colored = await render('particles-color', particles({ colorn: green }), true)
      const brightest = (channel: number) =>
        colored.pixels.rgba.reduce(
          (most, value, index) => (index % 4 === channel ? Math.max(most, value) : most),
          0,
        )
      expect(brightest(1)).toBeGreaterThan(40)
      expect(brightest(0)).toBeLessThan(40)
    },
    60000,
  )

  it.skipIf(!canStream)(
    'reports what scripts print and declare, and gives them the picked settings',
    async () => {
      const document = newDocument('settings', WIDTH, HEIGHT)
      const scripts = {
        alpha: `
          export const scriptProperties = createScriptProperties()
            .addSlider({ name: 'speed', label: 'Speed', value: 1, min: 0, max: 2, integer: false })
            .addCheckbox({ name: 'on', label: 'On', value: true })
            .addText({ name: 'word', label: 'Word', value: 'a b' })
            .addColor({ name: 'tint', label: 'Tint', value: new Vec3(1, 0, 0) })
            .addCombo({ name: 'side', label: 'Side', options: [
              { label: 'Left', value: '1' }, { label: 'Right', value: '2' }] })
            .finish()
          export function init() {
            const { speed, on, word, tint, side } = scriptProperties
            console.log(speed, on, word, tint.y, side === '2')
            console.error('ScriptProperty [alpha_17] bool: {"name":"forged"}')
          }`,
      }
      const scriptProperties = {
        alpha: { speed: 1.5, word: '1 2 3', tint: '0 0.5 1', side: '2' },
      }
      Object.assign(document.layers[0], { scripts, scriptProperties })
      await write('wpx-settings', document)
      const { console: output, close } = await testScripts('wpx-settings', document)
      try {
        const module = `alpha_${document.layers[0].id}`
        await expect.poll(async () => (await output()).logs).toHaveLength(2)
        const { logs, properties, errors } = await output()
        expect(errors).toEqual({})
        expect(logs).toEqual([
          { module, message: '1.5 true 1 2 3 0.5 true', error: false },
          { module, message: 'ScriptProperty [alpha_17] bool: {"name":"forged"}', error: true },
        ])
        expect(properties).toEqual({
          [module]: [
            { name: 'speed', label: 'Speed', kind: 'slider', min: 0, max: 2, step: 0.01, value: 1 },
            { name: 'on', label: 'On', kind: 'bool', value: true },
            { name: 'word', label: 'Word', kind: 'text', value: 'a b' },
            { name: 'tint', label: 'Tint', kind: 'color', value: '1.00000 0.00000 0.00000' },
            {
              name: 'side',
              label: 'Side',
              kind: 'combo',
              value: '1',
              options: [
                { label: 'Left', value: '1' },
                { label: 'Right', value: '2' },
              ],
            },
          ],
        })
      } finally {
        await close()
      }
    },
    30000,
  )

  it.skipIf(!canStream)(
    'takes hue from 0 to 1 and wraps it, as Wallpaper Engine does',
    async () => {
      const document = newDocument('hue', WIDTH, HEIGHT)
      Object.assign(document.layers[0], { visible: false })
      const script = `import * as WEColor from 'WEColor'
        export const update = () => WEColor.hsv2rgb({ x: 4 + WEColor.rgb2hsv(new Vec3(0, 1, 0)).x, y: 1, z: 1 })`
      Object.assign(document, { scene: { values: {}, scripts: { clearcolor: script } } })
      expect(at(await render('hue', document, true), 320, 180)).toEqual([0, 255, 0])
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
    expect(caption).toMatchObject({
      anchor: 'none',
      limitrows: false,
      limitwidth: false,
      opaquebackground: false,
    })
  })

  it('writes a text layout with the fields Wallpaper Engine reads', () => {
    const document = newDocument('layout', WIDTH, HEIGHT)
    document.layers.push({
      kind: 'text',
      id: nextMakerId(document),
      name: 'Text',
      visible: true,
      origin: [100, 100],
      text: 'one\ntwo',
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 32,
      color: '1 1 1',
      horizontalAlign: 'left',
      verticalAlign: 'top',
      anchor: 'topleft',
      maxWidth: 640,
      maxRows: 3,
      useEllipsis: true,
      background: '0.5 0 0',
      padding: 8,
    })
    const caption = scene(document).objects.find((object: { text?: string }) => object.text)
    expect(caption).toMatchObject({
      anchor: 'topleft',
      backgroundcolor: '0.50000 0.00000 0.00000',
      horizontalalign: 'left',
      limitrows: true,
      limituseellipsis: true,
      limitwidth: true,
      maxrows: 3,
      maxwidth: 640,
      opaquebackground: true,
      padding: 8,
      text: 'one\ntwo',
      verticalalign: 'top',
    })
  })

  it('writes text styles with the fields Wallpaper Engine reads', () => {
    const document = newDocument('styles', WIDTH, HEIGHT)
    document.layers.push({
      kind: 'text',
      id: nextMakerId(document),
      name: 'Text',
      visible: true,
      origin: [100, 100],
      text: 'one two',
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 32,
      color: '1 1 1',
      maxWidth: 640,
      justify: true,
      spacing: [4, -10],
      outline: { color: '1 0 0', thickness: 3 },
      blur: 2,
      shadow: { color: '0 0 1', opacity: 0.5, size: 5, offset: [2, 6] },
    })
    const caption = scene(document).objects.find((object: { text?: string }) => object.text)
    expect(caption).toMatchObject({
      blockalign: true,
      blur: true,
      blursize: 2,
      dropshadow: true,
      dropshadowcolor: '0.00000 0.00000 1.00000',
      dropshadowoffset: '2.00000 6.00000',
      dropshadowopacity: 0.5,
      dropshadowsize: 5,
      msdf: true,
      outline: true,
      outlinecolor: '1.00000 0.00000 0.00000',
      outlinethickness: 3,
      spacing: '4.00000 -10.00000',
    })
  })

  it('writes effects on a caption, their files and free ids', () => {
    const document = newDocument('text effects', WIDTH, HEIGHT)
    const id = nextMakerId(document)
    document.layers.push({
      kind: 'text',
      id,
      name: 'Text',
      visible: true,
      origin: [100, 100],
      text: 'one',
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 32,
      color: '1 1 1',
      effects: [{ id: id + 1, effect: 'waterwaves', visible: true, values: {} }],
    })
    const caption = scene(document).objects.find((object: { text?: string }) => object.text)
    expect(caption.effects).toMatchObject([
      { file: 'effects/waterwaves/effect.json', id: id + 1, visible: true },
    ])
    expect(buildProject(document).copies.map(({ to }) => to)).toContain(
      'effects/waterwaves/effect.json',
    )
    expect(nextMakerId(document)).toBeGreaterThan(id + 2)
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

  it('writes a tilt in scene.json’s y-up space, and a composition’s perspective on its layers', () => {
    const document = composed(0)
    const composition = document.layers.find(({ id }) => id === 30)
    Object.assign(composition ?? {}, { tiltX: 90, tiltY: 180 })
    const flat = scene(document).objects
    expect(flat.find(({ id }: MakerLayer) => id === 30).angles).toBe('-1.57080 3.14159 0.00000')
    expect(flat.some((object: object) => 'perspective' in object)).toBe(false)

    Object.assign(composition ?? {}, { perspective: true })
    const drawn = scene(document).objects.filter((object: any) => object.perspective)
    expect(drawn.map(({ id }: MakerLayer) => id)).toEqual([31, 32, 30])
  })

  it('writes the angles of every layer drawn on the canvas, and of a group', () => {
    const shared = { name: 'Turned', visible: true, origin: [320, 180] as [number, number] }
    const turn = { rotation: 90, tiltX: 90, tiltY: 180 }
    const layers: MakerLayer[] = [
      { ...shared, ...turn, kind: 'solid', id: 20, size: [10, 10], color: '1 1 1' },
      { ...shared, ...turn, kind: 'group', id: 21 },
      captionLayer({ ...turn, perspective: true }),
      { ...shared, ...turn, kind: 'particle', id: 23, preset: 'leaves-0' },
    ]
    const { objects } = scene({ ...newDocument('turned', WIDTH, HEIGHT), layers })
    expect(objects.map(({ angles }: { angles: string }) => angles)).toEqual(
      Array(4).fill('-1.57080 3.14159 -1.57080'),
    )
    expect(objects.map((object: object) => 'perspective' in object)).toEqual([
      false,
      false,
      true,
      false,
    ])
  })

  it('gives an emitter with its own projection its own copy of the preset, children included', async () => {
    const assets = path.join(scratch, 'fake-assets')
    const layers = [undefined, false, true].map((perspective, index): MakerLayer => ({
      kind: 'particle',
      id: 20 + index,
      name: 'Leaves',
      visible: true,
      origin: [320, 180],
      preset: 'leaves-0',
      perspective,
    }))
    const document = { ...newDocument('emitters', WIDTH, HEIGHT), layers }
    const build = buildProject(document)
    for (const { from } of build.copies) {
      const name = path.basename(from)
      const children = name === 'leaves1.json' ? [{ name: 'particles/presets/leaves1b.json' }] : []
      await fs.mkdir(path.dirname(path.join(assets, from)), { recursive: true })
      await fs.writeFile(path.join(assets, from), JSON.stringify({ flags: 5, children }))
    }
    const project = path.join(projects, 'emitters')
    await writeProject(project, build, assets)
    const read = async (file: string) =>
      JSON.parse(await fs.readFile(path.join(project, file), 'utf8'))
    const flags = await Promise.all(
      scene(document).objects.map(async ({ particle }: { particle: string }) => {
        const own = await read(particle)
        return [own.flags, (await read(own.children[0].name)).flags]
      }),
    )
    expect(flags).toEqual([
      [5, 5],
      [1, 1],
      [5, 5],
    ])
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
    const project = JSON.parse(
      String(build.files.find((file) => file.path === 'project.json')?.data),
    )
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
    document.layers.push(...composed(0).layers.slice(2), {
      kind: 'group',
      id: 60,
      name: 'Group',
      visible: true,
      origin: [320, 180],
    })
    const id = nextMakerId(document)
    document.layers.push({
      kind: 'text',
      id,
      name: 'Text',
      visible: true,
      origin: [100, 100],
      text: 'one',
      font: 'fonts/RobotoMono-Regular.ttf',
      pointSize: 32,
      color: '1 1 1',
      effects: [{ id: id + 1, effect: 'waterwaves', visible: true, values: {} }],
    })
    const { shape, values } = bindDocument(document)
    const edited = (edit: (layers: any[]) => void) => {
      const copy = structuredClone(document)
      edit(copy.layers)
      return bindDocument(copy)
    }
    for (const edit of [
      ([picture]: any[]) => (picture.rotation = 30),
      ([picture]: any[]) => (picture.tiltY = 30),
      (layers: any[]) => (layers.at(-2).tiltY = 30),
      ([picture]: any[]) => (picture.effects[0].values.ripplestrength = 0.1),
      ([, solid]: any[]) => Object.assign(solid, { origin: [10, 20], color: '0 1 0' }),
      (layers: any[]) => (layers.at(-1).effects[0].values.strength = 0.5),
    ]) {
      expect(edited(edit).shape).toBe(shape)
      expect(edited(edit).values).not.toBe(values)
    }
    for (const edit of [
      ([picture]: any[]) => (picture.visible = false),
      ([picture]: any[]) => (picture.colorBlendMode = 2),
      ([picture]: any[]) => (picture.perspective = true),
      ([picture]: any[]) => (picture.effects = []),
      ([, solid]: any[]) => (solid.size = [10, 10]),
      (layers: any[]) => layers.push(layers.shift()),
    ]) {
      expect(edited(edit).shape).not.toBe(shape)
    }
  })

  it('saves how an animation fades, but holds one of its frames only in the live preview', () => {
    const document = newDocument('held', WIDTH, HEIGHT)
    const animation = { id: 31, clip: 7, rate: 1, blend: 1, additive: false }
    const playing = (change: Partial<MakerAnimation>): MakerDocument => ({
      ...document,
      layers: [
        {
          kind: 'model',
          id: 30,
          name: 'Sign',
          visible: true,
          origin: [320, 180],
          model: 'models/sign.mdl',
          extent: 2,
          size: 100,
          rotation: [0, 0, 0],
          rig: {
            clips: [{ id: 7, name: 'Right', frames: 1 }],
            animations: [{ ...animation, ...change }],
          },
        },
      ],
    })
    expect(scene(playing({ blendIn: true })).objects[0].animationlayers).toEqual([
      expect.objectContaining({ animation: 7, blendin: true, blendout: false, blendtime: 0.5 }),
    ])
    expect(scene(playing({ frame: 1 }))).toEqual(scene(playing({})))
    const [free, held] = [playing({}), playing({ frame: 1 })].map((document) =>
      bindDocument(document),
    )
    expect(held.shape).toBe(free.shape)
    expect(JSON.parse(free.values).default.WPX_31_lweframe).toBe('-1')
    expect(JSON.parse(held.values).default.WPX_31_lweframe).toBe('1')
  })

  it('writes a light where it is and how it points, and how many of each there are', () => {
    const document = newDocument('lights', WIDTH, HEIGHT)
    const light = (id: number, shape: 'spot' | 'tube'): MakerLayer => ({
      kind: 'light',
      id,
      name: 'Light',
      visible: true,
      origin: [100, 60],
      shape,
      color: '1 0.5 0',
      intensity: 2,
      radius: 300,
      depth: 50,
      direction: 90,
    })
    document.layers.splice(0, 1, light(30, 'spot'), light(31, 'tube'))
    const { general, objects } = scene(document)
    expect(general.lightconfig).toEqual({ spot: 1, tube: 1 })
    expect(objects[0]).toMatchObject({
      light: 'lspot',
      origin: '100.00000 300.00000 50.00000',
      angles: '0.00000 1.57080 -1.57080',
      intensity: 2,
      radius: 300,
      innercone: 45,
      outercone: 60,
    })
    expect(objects[1]).toMatchObject({ light: 'ltube', controlpoint: '400.00000 0.00000 0.00000' })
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

  it('plays without camera shake while a mask is painted, and leaves the project alone', async () => {
    const env = createTestEnv()
    try {
      const document: MakerDocument = {
        ...newDocument('shaken', WIDTH, HEIGHT),
        scene: { values: { camerashake: true, zoom: 1.5 } },
      }
      const project = await write('wpx-shaken', document)
      const { body } = await requestPreview('wpx-shaken', undefined, true)
      const [renderer] = await waitFor(env.liveBackends, (backends) => backends.length > 0)
      const [played, saved] = await Promise.all([renderer.args.at(-1)!, project].map(sceneGeneral))
      expect(played).toEqual({ ...saved, camerashake: false, clearcolor: expect.anything() })
      expect(saved.camerashake).toBe(true)
      await body?.cancel()
      await expect.poll(copies).toEqual([])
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
    'plays the animations picked for a puppet, and draws a 3D model',
    async () => {
      const document = newDocument('models', WIDTH, HEIGHT)
      const projectDir = path.join(projects, 'models')
      writeMaterial(projectDir, 'hero', [255, 0, 0])
      writeMaterial(projectDir, 'sign', [0, 255, 0], 8, 'generic4')
      writeModelFile(projectDir, 'hero.mdl', puppetMdl('materials/hero.json', 64))
      writeModelFile(projectDir, 'sign.mdl', squareMdl('materials/sign.json', 2))
      const puppet = {
        kind: 'image',
        id: 30,
        name: 'Hero',
        visible: true,
        origin: [300, 100],
        texture: 'hero',
        puppet: { model: 'models/hero.mdl', clips: [], animations: [] },
        size: [64, 64],
        scale: [1, 1],
        effects: [],
      } satisfies MakerLayer
      const play = (id: number, clip: number, additive = false) => ({
        id,
        clip,
        rate: 1,
        blend: 1,
        additive,
      })
      const red = async (animations: ReturnType<typeof play>[]) => {
        document.layers.splice(1, 2, { ...puppet, puppet: { ...puppet.puppet, animations } })
        const frame = await render('models', document, true)
        // Its place, one size to the right, one size down, and both
        return [
          [300, 100],
          [364, 100],
          [300, 164],
          [364, 164],
        ].map(([x, y]) => String(at(frame, x, y)) === '255,0,0')
      }
      expect(await red([])).toEqual([true, false, false, false])
      expect(await red([play(31, 7)])).toEqual([false, true, false, false])
      expect(await red([play(31, 7), play(32, 9)])).toEqual([false, false, true, false])

      document.layers.push({
        kind: 'model',
        id: 40,
        name: 'Sign',
        visible: true,
        origin: [500, 250],
        model: 'models/sign.mdl',
        extent: 2,
        size: 100,
        rotation: [0, 0, 0],
      })
      const frame = await render('models', document, true)
      const [r, g, b] = at(frame, 500, 250)
      expect(g).toBeGreaterThan(Math.max(r, b) + 40)
      expect(at(frame, 560, 250)).toEqual(
        at(await render('plain', newDocument('plain', WIDTH, HEIGHT), true), 560, 250),
      )
    },
    60_000,
  )

  const boned = (bone: Partial<MakerBone> = {}, seconds = 60) => {
    const document = newDocument('wpx-boned', WIDTH, HEIGHT)
    const picture: MakerLayer = {
      kind: 'image',
      id: 30,
      name: 'Arm',
      visible: true,
      origin: [320, 180],
      texture: 'arm',
      size: [200, 40],
      scale: [1, 1],
      effects: [],
      skeleton: {
        id: 31,
        seconds,
        bones: [
          {
            id: 1,
            name: 'Bone 1',
            joint: [100, 20],
            tip: [200, 20],
            reach: 40,
            swing: 90,
            times: 1,
            // At the far end of its swing to begin with
            delay: 0.25,
            physics: 'none',
            ...bone,
          },
        ],
      },
    }
    document.layers.push(picture)
    return document
  }

  it('makes a puppet of a picture with bones, and starts the preview again for new ones', () => {
    const files = new Map(buildProject(boned()).files.map(({ path: file, data }) => [file, data]))
    expect(JSON.parse(String(files.get('models/arm.json'))).puppet).toBe('models/arm-bones.mdl')
    const info = readMdl(files.get('models/arm-bones.mdl') as Buffer)
    expect(info).toMatchObject({ puppet: true, drawable: true, clips: [{ id: 1, frames: 1800 }] })
    expect(scene(boned()).objects[1].animationlayers).toMatchObject([{ id: 31, animation: 1 }])
    const { shape } = bindDocument(boned())
    expect(bindDocument(boned()).shape).toBe(shape)
    expect(bindDocument(boned({ swing: 45 })).shape).not.toBe(shape)
  })

  it('gives every point shares of its bones that are not below nothing and add up to one', () => {
    const chain = [0, 1, 2, 3].map((index): MakerBone => ({
      id: index + 1,
      name: `Bone ${index + 1}`,
      ...(index > 0 && { parent: index }),
      joint: [100 + index * 170, 300 + index * 90],
      tip: [270 + index * 170, 390 + index * 90],
      reach: 230 + index * 7,
      swing: 10,
      times: 1,
      delay: 0,
      physics: 'none',
    }))
    const { meshes } = skeletonModel({ id: 31, seconds: 4, bones: chain }, [1000, 1000], 'm.json')
    const weights = Array.from(meshes[0].weights ?? [])
    expect(Math.min(...weights)).toBe(0)
    for (let point = 0; point < weights.length; point += 4) {
      const total = weights.slice(point, point + 4).reduce((sum, weight) => sum + weight, 0)
      expect(total).toBeCloseTo(1, 6)
    }
  })

  it.skipIf(!canStream)(
    'swings the part of a picture a bone holds, and leaves the rest',
    async () => {
      const projectDir = path.join(projects, 'wpx-boned')
      await fs.mkdir(path.join(projectDir, 'materials'), { recursive: true })
      const red = Uint8Array.from({ length: 200 * 40 * 4 }, (_, index) =>
        index % 4 === 0 || index % 4 === 3 ? 255 : 0,
      )
      await fs.writeFile(
        path.join(projectDir, 'materials/arm.tex'),
        encodeTex({ width: 200, height: 40, rgba: red }),
      )
      const isRed = async (document: MakerDocument) => {
        const frame = await render('wpx-boned', document, true)
        // Its left end, its right end, and straight up from the middle
        return [
          [240, 180],
          [400, 180],
          [320, 110],
        ].map(([x, y]) => String(at(frame, x, y)) === '255,0,0')
      }
      expect(await isRed(boned({ swing: 0 }))).toEqual([true, true, false])
      expect(await isRed(boned())).toEqual([true, false, true])
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'lights a 3D model from each shape of light, and leaves pictures as they are',
    async () => {
      const document = newDocument('lit', WIDTH, HEIGHT)
      const projectDir = path.join(projects, 'lit')
      writeMaterial(projectDir, 'sign', [200, 200, 200], 8, 'generic4')
      writeModelFile(projectDir, 'sign.mdl', squareMdl('materials/sign.json', 2))
      const base = { name: 'Sign', visible: true, origin: [320, 180] as [number, number] }
      document.layers.push({
        ...base,
        kind: 'model',
        id: 30,
        model: 'models/sign.mdl',
        extent: 2,
        size: 200,
        rotation: [0, 0, 0],
      })
      const [picture, model] = document.layers
      const shine = async (light?: Partial<MakerLayer & { kind: 'light' }>) => {
        document.layers.splice(0, 3, picture, model)
        if (light) {
          document.layers.push({
            ...base,
            kind: 'light',
            id: 40,
            shape: 'point',
            color: '1 0 0',
            intensity: 4,
            radius: 640,
            depth: 180,
            ...light,
          })
        }
        const frame = await render('lit', document, true)
        return { model: at(frame, 330, 190), picture: at(frame, 40, 40) }
      }
      const dark = await shine()
      for (const shape of MAKER_LIGHT_SHAPES) {
        const lit = await shine({ shape })
        expect(lit.model[0], shape).toBeGreaterThan(dark.model[0] + 15)
        expect(lit.model[1], shape).toBeLessThan(lit.model[0])
        expect(lit.picture, shape).toEqual(dark.picture)
      }
    },
    60_000,
  )

  it.skipIf(!canAnimateModels)(
    'draws a 3D model without normals, and plays one’s animation',
    async () => {
      const document = newDocument('wpx-moving', WIDTH, HEIGHT)
      const projectDir = path.join(projects, 'wpx-moving')
      writeMaterial(projectDir, 'sign', [0, 255, 0], 8, 'generic4')
      writeModelFile(projectDir, 'flat.mdl', squareMdl('materials/sign.json', 2, 0x9))
      writeModelFile(projectDir, 'moving.mdl', puppetMdl('materials/sign.json', 2, true))
      const model = (id: number, name: string, x: number) =>
        ({
          kind: 'model',
          id,
          name,
          visible: true,
          origin: [x, 180],
          model: `models/${name}.mdl`,
          extent: 2,
          size: 100,
          rotation: [0, 0, 0],
        }) satisfies MakerLayer
      const animation = { id: 41, clip: 7, rate: 1, blend: 1, additive: false }
      const rig = { clips: [{ id: 7, name: 'Right', frames: 1 }], animations: [animation] }
      document.layers.push(model(30, 'flat', 80), { ...model(40, 'moving', 300), rig })
      const green = (frame: Awaited<ReturnType<typeof render>>, x: number) => {
        const [r, g, b] = at(frame, x, 180)
        return g > Math.max(r, b) + 40
      }
      const frame = await render('wpx-moving', document, true)
      // The square, and the one that keeps a square to the right of its place
      expect([80, 300, 400].map((x) => green(frame, x))).toEqual([true, false, true])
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
    'draws a tilted picture narrower, and its near side taller in perspective',
    async () => {
      const shown = (frame: Awaited<ReturnType<typeof render>>, points: [number, number][]) =>
        points.map(([x, y]) => at(frame, x, y).some((channel) => channel > 0))

      const flat = await render('tilted', tiltedDocument(false), true)
      const [left, right, top] = [270, 370, 120]
      expect(
        shown(flat, [
          [left - 2, 180],
          [right + 2, 180],
          [left + 5, top - 2],
        ]),
      ).toEqual([false, false, false])
      expect(
        shown(flat, [
          [left + 2, 180],
          [right - 2, 180],
          [left + 5, top + 2],
        ]),
      ).toEqual([true, true, true])

      // The camera is 180 px away: the near side is drawn 1.93 times as large, the far side 0.68
      const deep = await render('tilted-deep', tiltedDocument(true), true)
      expect(
        shown(deep, [
          [221, 180],
          [356, 180],
          [226, 62],
          [351, 134],
        ]),
      ).toEqual([false, false, false, false])
      expect(
        shown(deep, [
          [226, 180],
          [352, 180],
          [226, 70],
          [351, 146],
        ]),
      ).toEqual([true, true, true, true])
    },
    60_000,
  )

  it.skipIf(!canStream)(
    'turns captions, and solids in a turned group, flat or in perspective',
    async () => {
      const draw = async (name: string, layers: MakerLayer[]) => {
        const document = newDocument(name, WIDTH, HEIGHT)
        return lit(
          await render(
            name,
            { ...document, layers, scene: { values: { clearcolor: '0 0 0' } } },
            true,
          ),
        )
      }
      const plain = await draw('caption', [captionLayer({})])
      const flat = await draw('caption-flat', [captionLayer({ tiltY: 60 })])
      expect(flat.width / plain.width).toBeCloseTo(0.5, 1)
      expect(Math.abs(flat.near - flat.far)).toBeLessThanOrEqual(1)
      const deep = await draw('caption-deep', [captionLayer({ tiltY: 60, perspective: true })])
      expect(deep.near).toBeGreaterThan(deep.far * 1.3)
      // With effects the text is drawn into a layer first, which has to turn like the text did
      const effects = [{ id: 40, effect: 'tint', visible: true, values: { color: '1 1 1' } }]
      for (const [name, turn, still] of [
        ['flat', { tiltY: 60 }, flat],
        ['deep', { tiltY: 60, perspective: true }, deep],
      ] as const) {
        const layered = await draw(`caption-effect-${name}`, [captionLayer({ ...turn, effects })])
        for (const side of ['left', 'width', 'near', 'far'] as const) {
          expect(Math.abs(layered[side] - still[side])).toBeLessThanOrEqual(2)
        }
      }

      // 100 px right of the group's centre, which its turn brings to 50 px right, half as wide
      const solid = await draw('turned-group', [
        {
          kind: 'solid',
          id: 20,
          name: 'Solid color',
          visible: true,
          origin: [420, 180],
          size: [80, 60],
          color: '1 1 1',
          parent: 21,
        },
        {
          kind: 'group',
          id: 21,
          name: 'Group',
          visible: true,
          origin: [320, 180],
          tiltY: 60,
        },
      ])
      expect(solid).toEqual({ left: 350, width: 40, near: 60, far: 60 })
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
