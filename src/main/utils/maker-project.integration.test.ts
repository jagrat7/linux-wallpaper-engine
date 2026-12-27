import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import {
  MAKER_PARTICLE_PRESETS,
  nextMakerId,
  type MakerDocument,
  type MakerLayer,
  type ScriptConsole,
} from '@wallpaperx/contracts/maker'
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
    projects: [],
  })
  const response = await makerPreviewResponse(
    new Request(`${url}&session=1&draft`, { method: 'POST', body: JSON.stringify(document) }),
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
        scripts: { visible: 'let n = 0; export function update() { return n++ < 1 || n > 5 }' },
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
