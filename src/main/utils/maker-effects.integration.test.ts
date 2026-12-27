import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerValue } from '@wallpaperx/contracts/maker'
import { decodePng, differingShare, testPicture, type Pixels } from '../../../dev/maker/png'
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

describe.skipIf(!canRender)('effects in linux-wallpaperengine', () => {
  it('refracts through a picked normal map, and not at all through a flat one', async () => {
    const document = withEffect('refraction', { texture_1: 'surface' })
    const plain = await draw('plain', newDocument('plain', WIDTH, HEIGHT))
    expect(differingShare(plain, await draw('flat', document, normal(128, 128)))).toBeLessThan(0.02)
    expect(differingShare(plain, await draw('lean', document, normal(230, 128)))).toBeGreaterThan(
      0.05,
    )
  })
})
