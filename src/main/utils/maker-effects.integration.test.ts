import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerValue } from '@wallpaperx/contracts/maker'
import {
  decodePng,
  differingShare,
  distinctColors,
  testPicture,
  type Pixels,
} from '../../../dev/maker/png'
import { hostCommandExists } from './host'
import { buildProject, newDocument, renderProject, writeProject } from './maker-project'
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
  await writeProject(projectDir, buildProject(document), assetsDir)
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
