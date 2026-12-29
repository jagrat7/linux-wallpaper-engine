import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import {
  MAKER_PARTICLE_PRESETS,
  type MakerDocument,
  type MakerLayer,
} from '@wallpaperx/contracts/maker'
import {
  CUSTOM_PARTICLES,
  PARTICLE_ELEMENTS,
  PARTICLE_GROUPS,
  type MakerParticleElement,
  type MakerParticleSystem,
  type ParticleElementType,
  type ParticleGroup,
  type ParticleValues,
} from '@wallpaperx/contracts/maker-particles'
import { decodePng } from '../../../dev/maker/png'
import { hostCommandExists, hostExecFileAsync } from './host'
import { readParticlePreset } from './maker-particles'
import { bindDocument, buildProject, imageLayer, newDocument, writeProject } from './maker-project'
import { TEX_FLAGS, encodeTex } from './tex'

const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
// Off-screen renders with the real renderer, opt-in like those of maker-project:
//   LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-particles.test.ts
const help =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('linux-wallpaperengine'))
    ? await hostExecFileAsync('linux-wallpaperengine', ['--help']).then(
        ({ stdout }) => stdout,
        () => '',
      )
    : ''
const draws = help.includes('particle-elements')

const WIDTH = 640
const HEIGHT = 360
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-particles-test-'))
afterAll(() => fs.rm(scratch, { recursive: true, force: true }))

let ids = 1
const element = (name: string, values: ParticleValues = {}): MakerParticleElement => ({
  id: ids++,
  name,
  values,
})
const point = (id: number, x: number, y: number) => ({
  id,
  position: [x, y] as [number, number],
  mode: 'Corner' as const,
})

/** Small white dots that appear at once and stay. */
const dots = (changes: Partial<MakerParticleSystem> = {}): MakerParticleSystem => ({
  material: { texture: 'particle/halo', values: {} },
  values: { maxcount: 300, starttime: 3 },
  renderer: [element('sprite')],
  emitter: [element('sphererandom', { rate: 60, distancemax: 100 })],
  initializer: [
    element('lifetimerandom', { min: 10, max: 10 }),
    element('sizerandom', { min: 12, max: 12 }),
  ],
  operator: [element('movement')],
  points: {},
  children: [],
  ...changes,
})

const PATH = 40
const PICTURE = 41
function documentOf(
  system: MakerParticleSystem,
  changes: Partial<Extract<MakerLayer, { kind: 'particle' }>> = {},
): MakerDocument {
  const document: MakerDocument = {
    ...newDocument('particles', WIDTH, HEIGHT, null),
    scene: { values: { clearcolor: '0 0 0' } },
  }
  document.layers.push(
    {
      kind: 'path',
      id: PATH,
      name: 'Path',
      visible: true,
      origin: [320, 100],
      closed: false,
      quality: 1,
      points: [point(1, -220, 0), point(2, 220, 0)],
    },
    { ...imageLayer(document, PICTURE, 'halves', 200, 100), visible: false },
    {
      kind: 'particle',
      id: 20,
      name: 'Particles',
      visible: true,
      origin: [WIDTH / 2, HEIGHT / 2],
      preset: CUSTOM_PARTICLES,
      system,
      links: { path: PATH, image: PICTURE },
      ...changes,
    },
  )
  return document
}

async function write(name: string, document: MakerDocument) {
  const projectDir = path.join(scratch, name)
  const materials = path.join(projectDir, 'materials')
  await fs.mkdir(materials, { recursive: true })
  // Red on the left and blue on the right
  const rgba = Buffer.alloc(200 * 100 * 4)
  for (let i = 0; i < 200 * 100; i++)
    rgba.set(i % 200 < 100 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4)
  await fs.writeFile(
    path.join(materials, 'halves.tex'),
    encodeTex({ width: 200, height: 100, rgba, flags: TEX_FLAGS.clampUvs }),
  )
  await fs.writeFile(path.join(materials, 'halves.tex-json'), '{"clampuvs":true}')
  await writeProject(projectDir, buildProject(document), assetsDir)
  return projectDir
}

interface Pixel {
  x: number
  y: number
  color: [number, number, number]
}
/** One frame, off screen: what is lit in it, and what the renderer said. */
async function render(name: string, document: MakerDocument) {
  const projectDir = await write(name, document)
  const file = path.join(projectDir, 'frame.png')
  const { stdout, stderr } = await hostExecFileAsync('linux-wallpaperengine', [
    '--headless',
    '--window',
    `0x0x${WIDTH}x${HEIGHT}`,
    '--silent',
    '--disable-mouse',
    '--no-fullscreen-pause',
    '--assets-dir',
    assetsDir,
    '--fps',
    '30',
    '--screenshot',
    file,
    '--screenshot-delay',
    '5',
    projectDir,
  ])
  const { rgba } = decodePng(await fs.readFile(file))
  const lit: Pixel[] = []
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const color: Pixel['color'] = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]
    if (Math.max(...color) > 60) lit.push({ x: i % WIDTH, y: Math.floor(i / WIDTH), color })
  }
  return { lit, log: stdout + stderr }
}
const range = (values: number[]) =>
  values.reduce(
    ([low, high], value) => [Math.min(low, value), Math.max(high, value)],
    [Infinity, -Infinity],
  )

const read = async (dir: string, file: string) =>
  JSON.parse(await fs.readFile(path.join(dir, file), 'utf8'))

describe('particle systems in a project', () => {
  it('writes the system, its material and its children as Wallpaper Engine keeps them', async () => {
    const child = dots({ material: { texture: 'halves', values: { blending: 'translucent' } } })
    const system = dots({
      material: {
        texture: 'particle/halo',
        normal: 'particle/halo_normal_sharp',
        values: { REFRACT: true, ui_editor_properties_refract_amount: 0.1 },
      },
      points: { 1: { offset: '100 0 0', flags: 2 } },
      children: [
        { id: 90, name: 'Sparks', values: { type: 'eventdeath', scale: 0.5 }, system: child },
      ],
    })
    const dir = await write('files', documentOf(system))
    const scene = await read(dir, 'scene.json')
    const object = scene.objects.find(({ id }: { id: number }) => id === 20)
    expect(object.particle).toBe('particles/wpx-20.json')
    expect(object.dependencies).toEqual([
      { id: PATH, index: 0, type: 'path' },
      { id: PICTURE, index: 0, type: 'emitterimage' },
    ])

    const file = await read(dir, object.particle)
    expect(file.emitter[0]).toMatchObject({ name: 'sphererandom', rate: 60 })
    expect(file.controlpoint).toHaveLength(8)
    expect(file.controlpoint[1]).toEqual({ id: 1, flags: 2, offset: '100 0 0' })
    expect(file.children[0]).toMatchObject({
      name: 'particles/wpx-20-90.json',
      type: 'eventdeath',
      scale: '0.5 0.5 0.5',
    })
    const [pass] = (await read(dir, file.material)).passes
    expect(pass).toMatchObject({
      shader: 'genericparticle',
      blending: 'additive',
      textures: ['particle/halo', 'particle/halo_normal_sharp'],
      combos: { REFRACT: 1 },
      constantshadervalues: { ui_editor_properties_refract_amount: 0.1 },
    })
    expect((await read(dir, 'materials/particle/wpx-20-90.json')).passes[0]).toMatchObject({
      blending: 'translucent',
      textures: ['halves'],
    })
  })

  it('cuts an own picture into frames beside it, and takes that back', async () => {
    const material = { texture: 'halves', values: {} }
    const sheet = { columns: 2, rows: 1, frames: 2 }
    const dir = await write('sheet', documentOf(dots({ material: { ...material, sheet } })))
    expect(await read(dir, 'materials/halves.tex-json')).toEqual({
      clampuvs: true,
      spritesheetsequences: [{ duration: 1, frames: 2, width: 100, height: 100 }],
    })
    await writeProject(dir, buildProject(documentOf(dots({ material }))), assetsDir)
    expect(await read(dir, 'materials/halves.tex-json')).toEqual({ clampuvs: true })
  })

  it('moves a control point with keys and scripts, from where the layer is', () => {
    const system = dots({ points: { 1: { offset: '50 20 0', flags: 2 } } })
    const document = documentOf(system, {
      tracks: {
        'controlpoint1.0': [
          { frame: 0, value: 50 },
          { frame: 60, value: 100 },
        ],
      },
    })
    const override = (built: ReturnType<typeof buildProject>) => {
      const scene = JSON.parse(String(built.files.find((file) => file.path === 'scene.json')?.data))
      return scene.objects.at(-1).instanceoverride.controlpoint1
    }
    const { value, animation } = override(buildProject(document))
    // The layer is at 320, 180 of a canvas 360 high, which scene.json counts from the bottom
    expect(value.split(' ').map(Number)).toEqual([370, 200, 0])
    expect(animation.c0.map((key: { value: number }) => key.value)).toEqual([370, 420])
    expect(Number(override(buildProject(document, 60)).split(' ')[0])).toBe(420)

    const scripted = documentOf(system, { scripts: { controlpoint1: 'export let update' } })
    expect(override(buildProject(scripted)).script).toBe('export let update')
  })

  it('restarts the preview when the system changes, and seeks its layer live', () => {
    const shape = (system: MakerParticleSystem, frame = 0) =>
      bindDocument(
        documentOf(system, {
          tracks: {
            'size.0': [
              { frame: 0, value: 1 },
              { frame: 60, value: 2 },
            ],
          },
        }),
        frame,
      ).shape
    const system = dots()
    expect(shape(system)).toBe(shape(system, 30))
    expect(shape({ ...system, values: { maxcount: 10 } })).not.toBe(shape(system))
  })

  it.skipIf(!existsSync(assetsDir))(
    'opens every shipped preset with elements it knows',
    async () => {
      const unknown = new Set<string>()
      const check = (system: MakerParticleSystem) => {
        for (const group of PARTICLE_GROUPS)
          for (const { name } of system[group])
            if (!PARTICLE_ELEMENTS[group].some((type) => type.name === name))
              unknown.add(`${group}: ${name}`)
        for (const child of system.children) check(child.system)
      }
      for (const preset of MAKER_PARTICLE_PRESETS)
        check(await readParticlePreset(assetsDir, preset))
      // The older spelling of the vortex the table has
      expect([...unknown]).toEqual(['operator: vortex'])
    },
  )
})

it.skipIf(!existsSync(assetsDir))('keeps what a preset’s child takes from its parent', async () => {
  const preset = MAKER_PARTICLE_PRESETS.find(({ particle }) =>
    particle.endsWith('dripping_water.json'),
  )
  if (!preset) throw new Error('expected Dripping water')
  const copied = (system: MakerParticleSystem): unknown[] => [
    ...Object.values(system.points).filter((point) => point.parentcontrolpoint !== undefined),
    ...system.children.flatMap((child) => copied(child.system)),
  ]
  const points = copied(await readParticlePreset(assetsDir, preset))
  expect(points).toContainEqual({ flags: 4, parentcontrolpoint: 1 })
})

describe.skipIf(!draws)('particle elements in the real renderer', { timeout: 60_000 }, () => {
  /** A system in which an element has what it needs. */
  const using = (group: ParticleGroup, type: ParticleElementType): MakerParticleSystem => {
    // Every field at its default, so each one is read
    const values = Object.fromEntries(
      type.fields
        .filter((field) => field.key !== 'flags')
        .map((field) => [field.key, field.default] as const),
    )
    const own = element(type.name, values)
    const system = dots()
    // A trail is as long as its particle is fast
    if (type.name.endsWith('trail'))
      return {
        ...dots({ renderer: [own] }),
        emitter: [element('sphererandom', { rate: 60, speedmin: 100, speedmax: 100 })],
      }
    if (type.child) {
      const child = dots({ [group]: [...system[group], own] })
      return {
        ...system,
        children: [{ id: 95, name: 'Child', values: { type: 'eventfollow' }, system: child }],
      }
    }
    const operator = [
      ...system.operator.filter(() => type.name !== 'movementpath'),
      ...(type.needs?.includes('angularmovement') ? [element('angularmovement')] : []),
    ]
    const others = group === 'operator' ? operator : system[group]
    return {
      ...system,
      operator,
      [group]: group === 'renderer' || group === 'emitter' ? [own] : [...others, own],
    }
  }

  const kinds = PARTICLE_GROUPS.flatMap((group) =>
    PARTICLE_ELEMENTS[group].map((type) => [group, type.name, type] as const),
  )
  it.concurrent.each(kinds)('draws the %s %s', async (group, name, type) => {
    const { log, lit } = await render(`${group}-${name}`, documentOf(using(group, type)))
    expect(log).not.toMatch(/unknown (particle|emitter|initializer|operator)/i)
    expect(lit.length).toBeGreaterThan(0)
  })

  it('spreads particles along the path picked, and only there', async () => {
    const emitter = [element('layerpath', { rate: 0, instantaneous: 100, sequential: 1 })]
    const { lit } = await render('along', documentOf(dots({ emitter, operator: [] })))
    const [left, right] = range(lit.map(({ x }) => x))
    const [top, bottom] = range(lit.map(({ y }) => y))
    expect(left).toBeLessThan(110)
    expect(right).toBeGreaterThan(530)
    expect(top).toBeGreaterThan(90)
    expect(bottom).toBeLessThan(110)
  })

  it('carries particles along the path', async () => {
    const system = dots({
      emitter: [element('layerpath', { rate: 0, instantaneous: 1, end: 0 })],
      operator: [element('movementpath', { speedmin: 100, speedmax: 100 })],
      values: { maxcount: 1, starttime: 2 },
    })
    const { lit } = await render('carried', documentOf(system))
    const [left, right] = range(lit.map(({ x }) => x))
    // Two seconds and a few frames at 100 pixels a second, from 100
    expect((left + right) / 2).toBeGreaterThan(290)
    expect((left + right) / 2).toBeLessThan(330)
  })

  it('stops particles at their edge on a plane', async () => {
    const operator = [
      element('movement', { gravity: '0 -800 0' }),
      element('collisionplane', { distance: -100, flags: 4, collisionbehavior: 'slide' }),
    ]
    const { lit } = await render('plane', documentOf(dots({ operator })))
    const [, bottom] = range(lit.map(({ y }) => y))
    // The plane is 100 below the layer, and particles are 12 wide
    expect(bottom).toBeGreaterThan(265)
    expect(bottom).toBeLessThanOrEqual(281)
  })

  it('emits from a picture layer in its colors', async () => {
    const emitter = [element('layerimage', { rate: 0, instantaneous: 300 })]
    const { lit } = await render('picture', documentOf(dots({ emitter, operator: [] })))
    const [left, right] = range(lit.map(({ x }) => x))
    expect(left).toBeGreaterThan(205)
    expect(right).toBeLessThan(435)
    expect(lit.some(({ x, color }) => x < 300 && color[0] > 150)).toBe(true)
    expect(lit.some(({ x, color }) => x < 300 && color[2] > color[0])).toBe(false)
  })

  it('gives each particle one frame of an own sprite sheet', async () => {
    const system = dots({
      material: {
        texture: 'halves',
        sheet: { columns: 2, rows: 1, frames: 2 },
        values: { blending: 'translucent' },
      },
      values: { maxcount: 300, starttime: 3, animationmode: 'randomframe' },
      emitter: [element('sphererandom', { rate: 10, distancemax: 160 })],
    })
    const { lit } = await render('frames', documentOf(system))
    const red = lit.filter(({ color }) => color[0] > 200 && color[2] < 50).length
    const blue = lit.filter(({ color }) => color[2] > 200 && color[0] < 50).length
    expect(red).toBeGreaterThan(50)
    expect(blue).toBeGreaterThan(50)
  })

  it('lights particles, with the ambient light only while it is on', async () => {
    const lit = async (ambient: boolean) => {
      const values = { LIGHTING: true, AMBIENTLIGHTING: ambient }
      const document: MakerDocument = {
        ...documentOf(dots({ material: { texture: 'particle/halo', values } })),
        scene: { values: { clearcolor: '0 0 0', ambientcolor: '0.0 1.0 0.0' } },
      }
      return (await render(`ambient-${ambient}`, document)).lit
    }
    const green = (await lit(true)).filter(({ color }) => color[1] > 60 && color[0] < 40)
    expect(green.length).toBeGreaterThan(50)
    expect(await lit(false)).toHaveLength(0)
  })
})
