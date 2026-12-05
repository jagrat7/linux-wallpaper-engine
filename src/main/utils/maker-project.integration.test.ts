import * as fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { nextMakerId, type MakerDocument } from '@wallpaperx/contracts/maker'
import { decodePng, differingShare, distinctColors, testPicture } from '../../../dev/maker/png'
import { hostCommandExists } from './host'
import { buildProject, newDocument, renderProject, writeProject } from './maker-project'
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

const WIDTH = 640
const HEIGHT = 360
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-maker-test-'))

afterAll(async () => {
  await fs.rm(scratch, { recursive: true, force: true })
})

const scene = (document: MakerDocument) => {
  const file = buildProject(document).files.find((entry) => entry.path === 'scene.json')
  return JSON.parse(file?.data ?? '{}')
}

async function render(name: string, document: MakerDocument) {
  const projectDir = path.join(scratch, name)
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
  const png = await renderProject({ projectDir, assetsDir, width: WIDTH, height: HEIGHT })
  return { projectDir, pixels: decodePng(png) }
}

describe('scene project generator', () => {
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
})
