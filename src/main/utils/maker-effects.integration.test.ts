import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type {
  MakerDocument,
  MakerEffectFile,
  MakerLayer,
  MakerPictureMaterial,
  MakerValue,
  ScriptConsole,
} from '@wallpaperx/contracts/maker'
import {
  decodePng,
  differingShare,
  distinctColors,
  testPicture,
  type Pixels,
} from '../../../dev/maker/png'
import { readEffect } from './effect-source'
import { hostCommandExists, hostExecFileAsync } from './host'
import {
  bindDocument,
  buildProject,
  makerPreviewResponse,
  newDocument,
  renderProject,
  writeProject,
} from './maker-project'
import { TEX_FLAGS, encodeTex } from './tex'

// Effects and layer materials as Lovely draws them, off screen and opt-in:
//   LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-effects.integration.test.ts
const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
const canRender =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('lovely'))
const help = canRender ? (await hostExecFileAsync('lovely', ['--help'])).stdout : ''
// Lovely 1.5.1 has neither, nor a name of its own for sunlight, normal and emissive maps on
// pictures, which came with the blend modes
const drawsMaterials = help.includes('material-blending')
const reportsShaders = help.includes('shader-errors')

const WIDTH = 320
const HEIGHT = 180
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-effects-'))
afterAll(() => fs.rm(scratch, { recursive: true, force: true }))

const fill = (width: number, height: number, ...pixel: number[]) =>
  Uint8Array.from({ length: width * height * pixel.length }, (_, at) => pixel[at % pixel.length])

const normal = (red: number, green: number) => ({
  'materials/surface.tex': encodeTex({ width: 8, height: 8, flow: fill(8, 8, red, green) }),
})

/** Draws a document whose picture is the test picture. `files` go in the project beside it. */
async function draw(
  name: string,
  document: MakerDocument,
  files: Record<string, Buffer> = {},
): Promise<Pixels> {
  const projectDir = path.join(scratch, name)
  const background = encodeTex({
    width: WIDTH,
    height: HEIGHT,
    rgba: testPicture(WIDTH, HEIGHT),
    flags: TEX_FLAGS.clampUvs,
  })
  for (const [file, data] of Object.entries({ 'materials/background.tex': background, ...files })) {
    await fs.mkdir(path.dirname(path.join(projectDir, file)), { recursive: true })
    await fs.writeFile(path.join(projectDir, file), data)
  }
  // Last, as it puts surface maps together from the pictures above
  await writeProject(projectDir, buildProject(document), assetsDir)
  const options = { projectDir, assetsDir, width: WIDTH, height: HEIGHT }
  return decodePng(await renderProject(options))
}

const withEffect = (effect: string, values: Record<string, MakerValue>) => {
  const document = newDocument(effect, WIDTH, HEIGHT)
  const [layer] = document.layers
  if (layer.kind === 'image') layer.effects.push({ id: 18, effect, visible: true, values })
  return document
}

/** A black canvas with a red square, under a layer that covers it and blurs what is below. */
const blurred = (covers?: 'screen' | 'canvas') => {
  const document = newDocument('blurred', WIDTH, HEIGHT, null)
  const solid = { kind: 'solid', visible: true, origin: [WIDTH / 2, HEIGHT / 2] } as const
  document.layers.push(
    { ...solid, id: 17, name: 'Back', origin: [160, 90], size: [WIDTH, HEIGHT], color: '0 0 0' },
    { ...solid, id: 18, name: 'Square', origin: [160, 90], size: [60, 60], color: '1 0 0' },
  )
  if (covers) {
    document.layers.push({
      kind: 'image',
      id: 19,
      name: 'Everything',
      visible: true,
      origin: [0, 0],
      size: [1, 1],
      scale: [1, 1],
      covers,
      effects: [{ id: 20, effect: 'blur', visible: true, values: {} }],
    })
  }
  return document
}

it('writes a layer over everything as Wallpaper Engine saves it, whatever the document says', () => {
  const object = (covers: 'screen' | 'canvas') => {
    const scene = buildProject(blurred(covers)).files.find(({ path }) => path === 'scene.json')
    return JSON.parse(String(scene?.data)).objects.at(-1)
  }
  const place = {
    origin: '160.00000 90.00000 0.00000',
    size: '320.00000 180.00000',
    parallaxDepth: '0.00000 0.00000',
  }
  expect(object('screen')).toMatchObject({ image: 'models/util/fullscreenlayer.json', ...place })
  expect(object('canvas')).toMatchObject({ image: 'models/util/projectlayer.json', ...place })
})

type Picture = Extract<MakerLayer, { kind: 'image' }>

const picture = (
  id: number,
  material?: MakerPictureMaterial,
  more: Partial<Picture> = {},
): Picture => ({
  kind: 'image',
  id,
  name: `Picture ${id}`,
  visible: true,
  origin: [WIDTH / 2, HEIGHT / 2],
  texture: 'plain',
  size: [WIDTH, HEIGHT],
  scale: [1, 1],
  effects: [],
  material,
  ...more,
})
const plainTexture = (...pixel: number[]) => ({
  'materials/plain.tex': encodeTex({ width: 4, height: 4, rgba: fill(4, 4, ...pixel) }),
})

/** The colour at a spot, given as shares of the width and height. */
const colorAt = ({ width, height, rgba }: Pixels, x: number, y = 0.5) => {
  const at = (Math.floor(y * height) * width + Math.floor(x * width)) * 4
  return [rgba[at], rgba[at + 1], rgba[at + 2]]
}

it('keeps pass ids apart when an effect was given more passes than its ids leave room for', () => {
  const document = withEffect('tint', {})
  const [layer] = document.layers
  if (layer.kind === 'image')
    layer.effects.push(
      { id: 20, effect: 'mine', visible: true, values: {} },
      { id: 21, effect: 'tint', visible: true, values: {} },
    )
  const effects: MakerDocument['effects'] = [
    {
      id: 'mine',
      name: 'Mine',
      description: '',
      group: '',
      passes: [{}, {}, {}],
      files: [],
      properties: [],
      support: 'works',
    },
  ]
  const scene = buildProject({ ...document, effects }).files.find(
    (file) => file.path === 'scene.json',
  )
  const [{ id, effects: written }] = JSON.parse(String(scene?.data)).objects
  const ids = [
    id,
    ...written.flatMap((effect: { id: number; passes: { id: number }[] }) => [
      effect.id,
      ...effect.passes.map((pass) => pass.id),
    ]),
  ]
  expect(new Set(ids).size).toBe(ids.length)
  expect(written.map((effect: { id: number }) => effect.id)).toEqual([18, 20, 21])
})

it('gives pictures that share a texture materials of their own only when they differ', () => {
  const document = newDocument('shared', WIDTH, HEIGHT, null)
  const lit: MakerPictureMaterial = {
    values: { LIGHTING: true, roughness: 0.2, metallic_map: 'masks/a' },
  }
  document.layers.push(picture(17), picture(18), picture(19, lit), picture(20, lit))
  const { files, surfaces } = buildProject(document)
  const json = (name: string) =>
    JSON.parse(String(files.find((file) => file.path === name)?.data ?? 'null'))
  const material = (id: number) => json(json(`models/layers/${id}/plain.json`).material)
  expect(material(18)).toEqual(json('materials/plain.json'))
  expect(json('materials/layers/18/plain.json')).toBeNull()
  expect(surfaces).toEqual([{ to: surfaces[0].to, channels: ['masks/a', null, null, null] }])
  expect(material(19).passes[0]).toMatchObject({
    blending: 'translucent',
    combos: { LIGHTING: 1, METALLIC_MAP: 1, PBRMASKS: 1 },
    constantshadervalues: { roughness: 0.2 },
    textures: ['plain', null, surfaces[0].to],
  })
  // The renderer reads a material once, so another one is another preview
  const { shape } = bindDocument(document)
  document.layers[3] = picture(20)
  expect(bindDocument(document).shape).not.toBe(shape)
})

describe.skipIf(!canRender)('materials in Lovely', () => {
  const light = (x: number): MakerLayer => ({
    kind: 'light',
    id: 90,
    name: 'Light',
    visible: true,
    origin: [x, HEIGHT / 2],
    shape: 'point',
    color: '1 1 1',
    intensity: 4,
    radius: 200,
    depth: 40,
  })
  const lit = (values: MakerPictureMaterial['values'], ...layers: MakerLayer[]) => {
    const document = newDocument('lit', WIDTH, HEIGHT, null)
    document.layers.push(picture(17, { values: { LIGHTING: true, ...values } }), ...layers)
    return document
  }
  const gray = plainTexture(128, 128, 128, 255)

  it('lights a lit picture near a light, and leaves the rest to the ambient color', async () => {
    const dark = await draw('lit-dark', lit({}), gray)
    // The scene's ambient of 0.3 on a grey of 128
    for (const channel of colorAt(dark, 0.2)) expect(Math.abs(channel - 38)).toBeLessThanOrEqual(3)
    const pixels = await draw('lit-near', lit({}, light(WIDTH * 0.2)), gray)
    expect(colorAt(pixels, 0.2)[0]).toBeGreaterThan(colorAt(dark, 0.2)[0] + 60)
    expect(colorAt(pixels, 0.95)).toEqual(colorAt(dark, 0.95))
    const plain = lit({ LIGHTING: false }, light(WIDTH * 0.2))
    expect(colorAt(await draw('unlit', plain, gray), 0.2)).toEqual([128, 128, 128])
  })

  it.skipIf(!drawsMaterials)(
    'lights a picture in the same place when it has an effect, is moved, scaled or turned',
    async () => {
      const still = { id: 60, effect: 'tint', visible: true, values: { alpha: 0 } }
      const near = async (name: string, more: Partial<Picture>) => {
        const document = newDocument(name, WIDTH, HEIGHT, null)
        document.layers.push(
          picture(17, { values: { LIGHTING: true } }, { size: [WIDTH * 2, HEIGHT * 2], ...more }),
          light(WIDTH * 0.2),
        )
        const pixels = await draw(name, document, gray)
        return [0.2, 0.5, 0.95].map((x) => colorAt(pixels, x)[0])
      }
      const plain = await near('lit-plain', {})
      expect(plain[0]).toBeGreaterThan(plain[1] + 30)
      const variants = {
        effect: { effects: [still] },
        moved: { effects: [still], origin: [WIDTH * 0.6, HEIGHT * 0.4] as [number, number] },
        scaled: { effects: [still], size: [WIDTH, HEIGHT], scale: [2, 2] } as Partial<Picture>,
        turned: { rotation: 180 },
        turnedWithEffect: { rotation: 180, effects: [still] },
      }
      for (const [name, more] of Object.entries(variants)) {
        const lit = await near(`lit-${name}`, more)
        const off = Math.max(...lit.map((value, at) => Math.abs(value - plain[at])))
        expect(off, `${name}: ${lit.join()} against ${plain.join()}`).toBeLessThanOrEqual(3)
      }
    },
  )

  it.skipIf(!drawsMaterials)('takes sunlight, all over', async () => {
    const sun = { ...light(0), shape: 'directional', intensity: 1 } as MakerLayer
    const pixels = await draw('lit-sun', lit({}, sun), gray)
    expect(colorAt(pixels, 0.1)[0]).toBeGreaterThan(60)
    expect(colorAt(pixels, 0.1)).toEqual(colorAt(pixels, 0.9))
  })

  it.skipIf(!drawsMaterials)('mirrors what is below through a normal map', async () => {
    const document = newDocument('mirror', WIDTH, HEIGHT, null)
    const values = { REFLECTION: true, texture_1: 'surface', roughness: 0 }
    document.layers.push(
      {
        kind: 'solid',
        id: 16,
        name: 'Below',
        visible: true,
        origin: [WIDTH / 2, HEIGHT / 2],
        size: [WIDTH, HEIGHT],
        color: '0 1 0',
      },
      picture(17, { values }),
    )
    const pixels = await draw('mirror', document, { ...gray, ...normal(230, 128) })
    const [red, green] = colorAt(pixels, 0.5)
    expect(green).toBeGreaterThan(red + 5)
  })

  it.skipIf(!drawsMaterials)(
    'shades by a normal map, and glows where the emissive map is white',
    async () => {
      const leaning = lit({ texture_1: 'surface' }, light(WIDTH / 2))
      const pixels = await draw('lit-normal', leaning, { ...gray, ...normal(220, 128) })
      // The surface leans right, so what is left of the light faces it
      expect(colorAt(pixels, 0.35)[0]).toBeGreaterThan(colorAt(pixels, 0.65)[0] + 20)
      const up = await draw('lit-up', leaning, { ...gray, ...normal(128, 220) })
      expect(colorAt(up, 0.5, 0.8)[0]).toBeGreaterThan(colorAt(up, 0.5, 0.2)[0] + 20)

      const half = Uint8Array.from({ length: 8 * 8 }, (_, at) => (at % 8 < 4 ? 255 : 0))
      const glow = lit({ emissive_map: 'glow', emissivecolor: '0 1 0' })
      const glowing = await draw('lit-glow', glow, {
        ...gray,
        'materials/glow.tex': encodeTex({ width: 8, height: 8, gray: half }),
      })
      const [red, green] = colorAt(glowing, 0.2)
      expect(green).toBeGreaterThan(red + 60)
      const [offRed, offGreen] = colorAt(glowing, 0.8)
      expect(Math.abs(offGreen - offRed)).toBeLessThanOrEqual(2)
    },
  )

  const over = [0.8, 0.4, 0.2]
  const under = [0.5, 0.25, 0.75]
  // Wallpaper Engine's blend states with an opaque picture; s is the picture and d what is below
  const MODES = {
    screen: (s, d) => s + d * (1 - s),
    multiply: (s, d) => s * d,
    subtractive: (s, d) => d - s,
    exclusion: (s, d) => s * (1 - d) + d * (1 - s),
    lighten: Math.max,
    darken: Math.min,
    modulate2x: (s, d) => 2 * s * d,
    negativetint: (s, d) => s * (1 - d),
    inversemultiply: (s, d) => d * (1 - s),
    modulatedadditive: (s, d) => s * d + d,
  } satisfies Partial<
    Record<NonNullable<MakerPictureMaterial['blending']>, (s: number, d: number) => number>
  >

  it('leaves the blending of what is drawn after it alone', async () => {
    const caption = (blending: MakerPictureMaterial['blending']) => {
      const document = newDocument('caption', WIDTH, HEIGHT, null)
      const small = { size: [20, 20] as [number, number], origin: [20, 20] as [number, number] }
      document.layers.push(picture(17, { values: {}, blending }, small), {
        kind: 'text',
        id: 18,
        name: 'Caption',
        visible: true,
        origin: [WIDTH / 2, HEIGHT / 2],
        text: 'MMMM',
        font: 'fonts/RobotoMono-Regular.ttf',
        pointSize: 24,
        color: '1 0.5 0',
      })
      return document
    }
    const plain = await draw('caption-plain', caption(undefined), gray)
    for (const mode of ['subtractive', 'darken'] as const) {
      const after = await draw(`caption-${mode}`, caption(mode), gray)
      // Only the small picture itself differs
      expect(differingShare(plain, after)).toBeLessThan(0.02)
    }
  })

  it.skipIf(!drawsMaterials)(
    'blends a material over what is below it in each of the native modes',
    async () => {
      const modes = Object.entries(MODES)
      const document = newDocument('modes', WIDTH, HEIGHT, null)
      document.layers.push({
        kind: 'solid',
        id: 17,
        name: 'Below',
        visible: true,
        origin: [WIDTH / 2, HEIGHT / 2],
        size: [WIDTH, HEIGHT],
        color: under.join(' '),
      })
      const column = WIDTH / modes.length
      modes.forEach(([mode], index) => {
        const blending = mode as NonNullable<MakerPictureMaterial['blending']>
        const place = {
          origin: [(index + 0.5) * column, HEIGHT / 2],
          size: [column, HEIGHT],
        } as const
        document.layers.push(
          picture(
            18 + index,
            { values: {}, blending },
            { ...place, origin: [...place.origin], size: [...place.size] },
          ),
        )
      })
      const pixels = await draw('modes', document, plainTexture(204, 102, 51, 255))
      modes.forEach(([mode, blend], index) => {
        const drawn = colorAt(pixels, (index + 0.5) / modes.length)
        const wanted = over.map((s, channel) =>
          Math.round(255 * Math.min(1, Math.max(0, blend(s, under[channel])))),
        )
        const off = Math.max(...drawn.map((value, channel) => Math.abs(value - wanted[channel])))
        expect(off, `${mode}: drew ${drawn.join()}, not ${wanted.join()}`).toBeLessThanOrEqual(4)
      })
    },
  )
})

describe.skipIf(!canRender)('a project’s own effect in Lovely', () => {
  const frag = (body: string) => `uniform sampler2D g_Texture0; // {"hidden":true}
uniform vec3 u_Color; // {"material":"color","label":"Color","type":"color","default":"0 0 1"}
varying vec2 v_TexCoord;
void main() {
${body}
}
`
  const files: Record<string, string> = {
    'effects/mine/effect.json': '{"passes":[{"material":"materials/effects/mine.json"}]}',
    'materials/effects/mine.json': '{"passes":[{"shader":"effects/mine"}]}',
    'shaders/effects/mine.vert': `uniform mat4 g_ModelViewProjectionMatrix;
attribute vec3 a_Position;
attribute vec2 a_TexCoord;
varying vec2 v_TexCoord;
void main() {
  gl_Position = mul(vec4(a_Position, 1.0), g_ModelViewProjectionMatrix);
  v_TexCoord = a_TexCoord;
}
`,
    'shaders/effects/mine.frag': frag(
      '  gl_FragColor = vec4(texSample2D(g_Texture0, v_TexCoord).rgb * 0.0 + u_Color, 1.0);',
    ),
  }
  const own = (values: Record<string, MakerValue>): MakerDocument => {
    const { dependencies: _dependencies, ...effect } = readEffect(
      'mine',
      (file) => files[file] ?? null,
    )
    return { ...withEffect('mine', values), effects: [{ ...effect, files: [], support: 'works' }] }
  }
  const written = Object.fromEntries(
    Object.entries(files).map(([file, text]) => [file, Buffer.from(text)]),
  )

  it('draws with the settings its shader declares', async () => {
    expect(colorAt(await draw('own-default', own({}), written), 0.5)).toEqual([0, 0, 255])
    const red = await draw('own-red', own({ color: '1 0 0' }), written)
    expect(colorAt(red, 0.5)).toEqual([255, 0, 0])
  })

  it.skipIf(!reportsShaders)(
    'tests edited files from a copy, and says where a shader does not compile',
    async () => {
      const id = 'wpx-own'
      await draw(id, own({}), written)
      const path = 'shaders/effects/mine.frag'
      const draft: MakerEffectFile[] = [{ path, text: frag('  gl_FragColor = vec4(missing);') }]
      const url = `maker-preview://project/${id}?v=1&test=own`
      const snapshot = async () => ({
        install: { root: scratch, assetsDir },
        canReportShaders: true,
        canBlendMaterials: true,
        canDrawParticles: false,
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
      const body = JSON.stringify({ document: own({}), files: draft })
      const request = new Request(`${url}&session=1&draft`, { method: 'POST', body })
      const reader = (await makerPreviewResponse(request, snapshot)).body!.getReader()
      await reader.read()
      const console = await makerPreviewResponse(new Request(`${url}&console`), snapshot)
      const { shaders }: ScriptConsole = await console.json()
      await reader.cancel()
      expect(shaders[0]).toMatchObject({ file: path, line: 5 })
      expect(shaders[0].message).toContain('missing')
      expect(await fs.readFile(`${scratch}/${id}/${path}`, 'utf8')).toBe(files[path])
    },
  )
})

describe.skipIf(!canRender)('effects in Lovely', () => {
  it('refracts through a picked normal map, and not at all through a flat one', async () => {
    const document = withEffect('refraction', { texture_1: 'surface' })
    const plain = await draw('plain', newDocument('plain', WIDTH, HEIGHT))
    expect(differingShare(plain, await draw('flat', document, normal(128, 128)))).toBeLessThan(0.02)
    expect(differingShare(plain, await draw('lean', document, normal(230, 128)))).toBeGreaterThan(
      0.05,
    )
  })

  it.each(['screen', 'canvas'] as const)('blurs all that is below a %s layer', async (covers) => {
    const sharp = await draw(`sharp-${covers}`, blurred())
    const soft = await draw(`soft-${covers}`, blurred(covers))
    expect(distinctColors(sharp)).toBeLessThan(5)
    expect(distinctColors(soft)).toBeGreaterThan(20)
    // What it covers is still there, and the corners stay as they were
    expect(differingShare(sharp, soft)).toBeLessThan(0.5)
  })
})
