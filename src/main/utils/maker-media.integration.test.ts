import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import { decodePng, differingShare } from '../../../dev/maker/png'
import { hostCommandExists, hostExecFileAsync } from './host'
import { buildProject, newDocument, renderProject, writeProject } from './maker-project'
import { solidTex, videoTexHeader } from './tex'

// Videos, fonts and pictures of the user's own, drawn by the installed linux-wallpaperengine:
//   LWE_RENDER_TESTS=1 bun run test src/main/utils/maker-media.integration.test.ts
const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
const canRender =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('linux-wallpaperengine')) &&
  (await hostCommandExists('ffmpeg'))
const help = canRender ? (await hostExecFileAsync('linux-wallpaperengine', ['--help'])).stdout : ''

const WIDTH = 320
const HEIGHT = 180
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-media-test-'))
afterAll(() => fs.rm(scratch, { recursive: true, force: true }))

const video = async (color: string) => {
  const file = path.join(scratch, `${color}.mp4`)
  const source = `color=${color}:s=${WIDTH}x${HEIGHT}:d=1:r=30`
  const args = ['-v', 'error', '-y', '-f', 'lavfi', '-i', source, '-pix_fmt', 'yuv420p', file]
  await hostExecFileAsync('ffmpeg', args)
  return file
}

const picture: MakerLayer = {
  kind: 'image',
  id: 17,
  name: 'Picture',
  visible: true,
  origin: [WIDTH / 2, HEIGHT / 2],
  texture: 'picture',
  size: [WIDTH, HEIGHT],
  scale: [1, 1],
  effects: [],
}

async function render(
  name: string,
  document: Partial<MakerDocument>,
  files: Record<string, Buffer> = {},
  settings?: Record<string, string>,
) {
  const projectDir = path.join(scratch, name)
  const build = buildProject({
    ...newDocument(name, WIDTH, HEIGHT, null),
    scene: { values: { clearcolor: '0 0 0' } },
    ...document,
  })
  await writeProject(projectDir, build, assetsDir)
  for (const [file, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(projectDir, file)), { recursive: true })
    await fs.writeFile(path.join(projectDir, file), data)
  }
  if (settings) {
    // The renderer takes what a user set from the command line, over the wallpaper's own
    const project = path.join(projectDir, 'project.json')
    const json = JSON.parse(await fs.readFile(project, 'utf8'))
    for (const [key, value] of Object.entries(settings)) json.general.properties[key].value = value
    await fs.writeFile(project, JSON.stringify(json))
  }
  return decodePng(
    await renderProject({
      projectDir,
      assetsDir,
      width: WIDTH,
      height: HEIGHT,
      settleMs: 1000,
      headless: true,
    }),
  )
}

const middle = ({ rgba }: { rgba: Uint8Array }) => {
  const at = ((HEIGHT / 2) * WIDTH + WIDTH / 2) * 4
  return [...rgba.subarray(at, at + 3)].map((channel) => Math.round(channel / 51))
}

describe.skipIf(!canRender)('media in a real render', () => {
  it('plays a video as a picture, which effects work on', async () => {
    const mp4 = await fs.readFile(await video('lime'))
    const tex = Buffer.concat([videoTexHeader(WIDTH, HEIGHT, mp4.length), mp4])
    const files = { 'materials/picture.tex': tex }
    const layer = { ...picture, video: true }
    expect(middle(await render('video', { layers: [layer] }, files))).toEqual([0, 5, 0])
    const tinted = {
      ...layer,
      effects: [{ id: 18, effect: 'tint', visible: true, values: { color: '1 0 0' } }],
    }
    const [red, green] = middle(await render('video-tint', { layers: [tinted] }, files))
    expect(green).toBeLessThan(5)
    expect([red, green]).not.toEqual([0, 5])
  }, 60000)

  it('draws a caption in an imported font', async () => {
    const caption = (font: string): MakerLayer => ({
      kind: 'text',
      id: 17,
      name: 'Caption',
      visible: true,
      origin: [WIDTH / 2, HEIGHT / 2],
      text: 'Harbour',
      font,
      pointSize: 14,
      color: '1 1 1',
    })
    const own = await fs.readFile(path.join(assetsDir, 'fonts/Lazer84.ttf'))
    const [shipped, imported, other] = await Promise.all([
      render('font-shipped', { layers: [caption('fonts/Lazer84.ttf')] }),
      render('font-own', { layers: [caption('fonts/My Own.ttf')] }, { 'fonts/My Own.ttf': own }),
      render('font-other', { layers: [caption('fonts/RobotoMono-Regular.ttf')] }),
    ])
    expect(differingShare(imported, shipped)).toBe(0)
    expect(differingShare(imported, other)).toBeGreaterThan(0.005)
  }, 60000)

  it.skipIf(!help.includes('scene-media'))(
    'shows the picture or video a user picked, cropped to the layer',
    async () => {
      const layers: MakerLayer[] = [
        { ...picture, size: [120, 120], bindings: { texture: 'photo' } },
      ]
      const properties: MakerDocument['properties'] = [
        { name: 'photo', type: 'scenetexture', text: 'Photo', value: '' },
      ]
      const files = {
        'materials/picture.tex': solidTex(8, 8, [255, 0, 0, 255]),
      }
      // Blue in the middle third and yellow beside it, so only a stretched picture shows yellow
      const wide = path.join(scratch, 'wide.png')
      await hostExecFileAsync('ffmpeg', [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=yellow:s=300x100',
        '-vf',
        'drawbox=x=100:w=100:c=blue:t=fill',
        '-frames:v',
        '1',
        wide,
      ])
      const show = (name: string, photo: string) =>
        render(name, { layers, properties }, files, { photo })
      const own = await show('user-none', '')
      const cropped = await show('user-picture', wide)
      const played = await show('user-video', await video('lime'))
      const lost = await show('user-lost', '/no/such/picture.png')
      expect([own, cropped, played, lost].map(middle)).toEqual([
        [5, 0, 0],
        [0, 0, 5],
        [0, 5, 0],
        [5, 0, 0],
      ])
      const left = (HEIGHT / 2) * WIDTH + WIDTH / 2 - 55
      expect(cropped.rgba[left * 4 + 2]).toBeGreaterThan(200)
    },
    90000,
  )
})
