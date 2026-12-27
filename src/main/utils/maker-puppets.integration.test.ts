import { existsSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterAll, describe, expect, it } from 'vite-plus/test'
import type { MakerDocument, MakerLayer } from '@wallpaperx/contracts/maker'
import type { PuppetAnimation, PuppetSource } from '@wallpaperx/contracts/puppet'
import { compilePuppet } from '@wallpaperx/puppet/compile'
import { pointsOf } from '@wallpaperx/puppet/pose'
import { makeSheet, type PlacedBitmap, type SheetPart } from '@wallpaperx/puppet/sheet'
import { decodePng } from '../../../dev/maker/png'
import { hostCommandExists, hostExecFileAsync } from './host'
import {
  attachedPlace,
  buildProject,
  newDocument,
  renderProject,
  writeProject,
} from './maker-project'
import { writeMdl } from './mdl-writer'
import { encodeTex } from './tex'

// Puppets as the renderer draws them, off screen: `LWE_RENDER_TESTS=1 bun run test` on this file
const assetsDir = path.join(
  os.homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
const help =
  process.env.LWE_RENDER_TESTS === '1' &&
  existsSync(assetsDir) &&
  (await hostCommandExists('linux-wallpaperengine'))
    ? await hostExecFileAsync('linux-wallpaperengine', ['--help']).then(
        ({ stdout }) => stdout,
        () => '',
      )
    : ''
const canRig = help.includes('puppet-rigs')

const [WIDTH, HEIGHT] = [320, 180]
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'lwe-puppet-test-'))
afterAll(() => fs.rm(scratch, { recursive: true, force: true }))

const [RED, GREEN, BLUE] = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
]
const block = (
  [x, y, width, height]: readonly [number, number, number, number],
  color: readonly number[],
): PlacedBitmap => ({
  x,
  y,
  width,
  height,
  rgba: Uint8Array.from({ length: width * height * 4 }, (_, at) => [...color, 255][at % 4]),
})
/** A red body with a green arm to its right, and a face that can be red or blue. */
const parts: SheetPart[] = [
  { key: 'body', name: 'Body', joint: [160, 90], drawing: block([140, 60, 40, 80], RED), order: 0 },
  {
    key: 'arm',
    name: 'Arm',
    parent: 'body',
    joint: [184, 90],
    order: 1,
    drawing: block([180, 84, 60, 12], GREEN),
  },
  {
    key: 'face',
    name: 'Face',
    parent: 'body',
    joint: [160, 40],
    order: 2,
    swaps: [
      {
        key: 'face',
        name: 'Face',
        drawings: [
          { key: 'calm', name: 'Calm', ...block([145, 20, 30, 30], RED) },
          { key: 'cold', name: 'Cold', ...block([145, 20, 30, 30], BLUE) },
        ],
      },
    ],
  },
]
const still: PuppetAnimation = { id: 7, name: 'Still', mode: 'loop', fps: 30, length: 60 }

let count = 0
/** Draws the character playing one motion, with `others` in the scene, and reads a few places. */
async function draw(
  change: (source: PuppetSource) => PuppetSource,
  others: MakerLayer[] = [],
  /** Paints a mask over everything red. */
  painted = false,
) {
  const { sheet, source } = makeSheet(
    parts,
    { width: WIDTH, height: HEIGHT },
    {
      texture: 'hero',
      largest: 4096,
    },
  )
  const size: [number, number] = [sheet.width, sheet.height]
  const mask =
    painted && Uint8Array.from({ length: size[0] * size[1] }, (_, at) => sheet.rgba[at * 4])
  const { model } = compilePuppet(change(source), {
    size,
    mask: () => (mask ? { ...sheet, data: mask } : null),
  })
  const document: MakerDocument = {
    ...newDocument('puppet', WIDTH, HEIGHT, null),
    scene: { values: { clearcolor: '0 0 0' } },
  }
  document.layers.push(
    {
      kind: 'image',
      id: 20,
      name: 'Hero',
      visible: true,
      texture: 'hero',
      origin: [WIDTH / 2, HEIGHT / 2],
      size,
      scale: [1, 1],
      effects: [],
      puppet: {
        model: 'models/hero_puppet.mdl',
        drawn: true,
        points: pointsOf(model, sheet),
        clips: [{ id: 7, name: 'Still', frames: 60 }],
        animations: [{ id: 21, clip: 7, rate: 0, blend: 1, additive: false }],
      },
    },
    ...others,
  )
  const projectDir = path.join(scratch, `puppet-${count++}`)
  await writeProject(projectDir, buildProject(document), assetsDir)
  await fs.mkdir(path.join(projectDir, 'models'), { recursive: true })
  await fs.writeFile(path.join(projectDir, 'models/hero_puppet.mdl'), writeMdl(model))
  await fs.writeFile(path.join(projectDir, 'materials/hero.tex'), encodeTex(sheet))
  if (mask) {
    const { width, height } = sheet
    await fs.writeFile(
      path.join(projectDir, 'materials/clip.tex'),
      encodeTex({ width, height, gray: mask }),
    )
  }
  const { rgba } = decodePng(
    await renderProject({ projectDir, assetsDir, width: WIDTH, height: HEIGHT, headless: true }),
  )
  return (x: number, y: number) => {
    const color = rgba.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3)
    const strongest = Math.max(...color)
    return strongest < 60 ? 'none' : ['red', 'green', 'blue'][color.indexOf(strongest)]
  }
}
const playing = (more: Partial<PuppetAnimation>) => (source: PuppetSource) => ({
  ...source,
  animations: [{ ...still, ...more }],
})

it('places a layer from the point it moves with, however the puppet is turned and sized', () => {
  const puppet: MakerLayer = {
    kind: 'image',
    id: 1,
    name: 'Hero',
    visible: true,
    texture: 'hero',
    effects: [],
    origin: [100, 100],
    size: [40, 40],
    scale: [2, 2],
    rotation: 90,
    puppet: {
      model: 'models/hero_puppet.mdl',
      clips: [],
      animations: [],
      points: [{ name: 'Hand', place: [30, 20], angle: 0 }],
    },
  }
  const dot: MakerLayer = {
    kind: 'solid',
    id: 2,
    name: 'Dot',
    visible: true,
    color: '1 1 1',
    size: [4, 4],
    // The point is 20 pixels below the middle, as the puppet lies on its side
    origin: [100, 140],
    attach: { layer: 1, point: 'Hand' },
  }
  expect(attachedPlace(dot, [puppet, dot])).toEqual({
    origin: [expect.closeTo(10), expect.closeTo(0)],
    turn: 90,
    scale: [2, 2],
  })
  // It stays as large and as level as it is on the canvas
  const document = { ...newDocument('attached', WIDTH, HEIGHT, null), layers: [puppet, dot] }
  const scene = buildProject(document).files.find((file) => file.path === 'scene.json')
  expect(JSON.parse(String(scene?.data)).objects[1]).toMatchObject({
    parent: 1,
    attachment: 'Hand',
    scale: '0.50000 0.50000 1.00000',
    angles: expect.stringMatching(/ 1\.57080$/),
  })
  expect(attachedPlace({ ...dot, attach: { layer: 1, point: 'Foot' } }, [puppet])).toBeNull()
})

describe.skipIf(!canRig)('puppets made here, drawn by the renderer', () => {
  it('puts a character’s parts together', async () => {
    const at = await draw(playing({}))
    expect([at(160, 100), at(220, 90), at(160, 35), at(60, 90)]).toEqual([
      'red',
      'green',
      'red',
      'none',
    ])
  })

  it('turns a bone, and shows another drawing', async () => {
    const at = await draw(
      playing({
        bones: [{ id: 2, angles: { c0: [], c1: [], c2: [{ frame: 0, value: Math.PI / 2 }] } }],
        appearanceselections: [{ group: 1, keys: [{ frame: 0, appearance: 2 }] }],
      }),
    )
    // The arm points up, and the face is the blue one
    expect([at(184, 50), at(225, 90), at(160, 35)]).toEqual(['green', 'none', 'blue'])
  })

  it('fades one bone’s part and leaves the others', async () => {
    const at = await draw(playing({ bones: [{ id: 2, alpha: [{ frame: 0, value: 0 }] }] }))
    expect([at(160, 100), at(220, 90)]).toEqual(['red', 'none'])
  })

  it('moves a layer with a point on a bone', async () => {
    const dot: MakerLayer = {
      kind: 'solid',
      id: 30,
      name: 'Dot',
      visible: true,
      color: '0 0 1',
      origin: [230, 90],
      size: [10, 10],
      attach: { layer: 20, point: 'Hand' },
    }
    const withPoint = (value: number) => (source: PuppetSource) => ({
      ...playing({ bones: [{ id: 2, angles: { c0: [], c1: [], c2: [{ frame: 0, value }] } }] })(
        source,
      ),
      puppet: {
        ...source.puppet,
        attachments: [
          { name: 'Hand', parent: 2, transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 46, 0, 0, 1] },
        ],
      },
    })
    const rest = await draw(withPoint(0), [dot])
    const raised = await draw(withPoint(Math.PI / 2), [dot])
    expect([rest(230, 90), raised(230, 90), raised(184, 44)]).toEqual(['blue', 'none', 'blue'])
  })

  it('shows a clipped part only over what was painted', async () => {
    const clipped = (source: PuppetSource): PuppetSource => ({
      ...playing({})(source),
      puppet: {
        ...source.puppet,
        clippingmasks: [{ id: 1, texture: 'clip' }],
        vertexislands: source.puppet.vertexislands?.map((island) =>
          island.name === 'Arm' ? { ...island, clippingmaskid: 1 } : island,
        ),
      },
    })
    // The arm turned back over the body reaches out behind it
    const turned = { c0: [], c1: [], c2: [{ frame: 0, value: Math.PI }] }
    const back = (source: PuppetSource): PuppetSource => ({
      ...source,
      animations: [{ ...still, bones: [{ id: 2, angles: turned }] }],
    })
    const whole = await draw(back)
    const cut = await draw((source) => back(clipped(source)), [], true)
    expect([whole(150, 90), whole(130, 90)]).toEqual(['green', 'green'])
    expect([cut(150, 90), cut(130, 90), cut(160, 120)]).toEqual(['green', 'none', 'red'])
  })
})
