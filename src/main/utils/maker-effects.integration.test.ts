import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type {
  MakerDocument,
  MakerEffectFile,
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
import { hostCommandExists } from './host'
import {
  buildProject,
  makerPreviewResponse,
  newDocument,
  renderProject,
  writeProject,
} from './maker-project'
import { TEX_FLAGS, encodeTex } from './tex'

// Effects and layer materials as linux-wallpaperengine draws them, off screen and opt-in:
//   LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-effects.integration.test.ts
const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
const canRender =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('linux-wallpaperengine'))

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
  const options = { projectDir, assetsDir, width: WIDTH, height: HEIGHT, headless: true }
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

describe.skipIf(!canRender)('a project’s own effect in linux-wallpaperengine', () => {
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

  it('tests edited files from a copy, and says where a shader does not compile', async () => {
    const id = 'wpx-own'
    await draw(id, own({}), written)
    const path = 'shaders/effects/mine.frag'
    const draft: MakerEffectFile[] = [{ path, text: frag('  gl_FragColor = vec4(missing);') }]
    const url = `maker-preview://project/${id}?v=1&test=own`
    const snapshot = async () => ({
      install: { root: scratch, assetsDir },
      canRender: true,
      canStream: true,
      canEditLive: true,
      canAnimateModels: false,
      canWrapLoop: false,
      canAnimateLayers: false,
      canReportShaders: true,
      canRunEvents: false,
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
  })
})

describe.skipIf(!canRender)('effects in linux-wallpaperengine', () => {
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
