import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { homedir } from 'node:os'
import { resolveHostCommand } from '../../src/main/utils/host'
import {
  buildProject,
  makerJson,
  newDocument,
  renderProject,
  writeProject,
} from '../../src/main/utils/maker-project'
import { decodePng, differingShare, distinctColors, type Pixels } from './png'

function redBounds({ width, height, rgba }: Pixels) {
  let count = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      if (rgba[offset] <= 200 || rgba[offset + 1] >= 100 || rgba[offset + 2] >= 80) continue
      count++
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  return { count, minX, minY, maxX, maxY }
}

const fixtures = process.argv[2]
assert(fixtures, 'Usage: bun dev/maker/puppet-runtime.ts <puppet_probe.py output directory>')
const output = await fs.mkdtemp(path.join(path.resolve('dev/re/out'), 'puppet-runtime-'))
const assetsDir = path.join(
  homedir(),
  '.local/share/Steam/steamapps/common/wallpaper_engine/assets',
)
const captures = new Map<string, Pixels>()
const blendingModels: Record<string, string> = {
  'blend-reference-zero': 'reference-animation',
  'blend-reference-half': 'reference-animation',
  'blend-reference-full': 'reference-animation',
  'blend-additive-stack': 'stacking',
  'blend-override-order': 'layers',
}
const cases = [
  'plain',
  'rest',
  'linear',
  'warp',
  'warp-v13',
  'missing',
  ...(process.argv.includes('--blending') ? Object.keys(blendingModels) : []),
  ...(process.argv.includes('--tracks')
    ? ['animation-disabled', 'animation-combined', 'multi-tail-playback']
    : []),
  ...(process.argv.includes('--morphs') ? ['morph-position', 'morph-alpha', 'morph-animated'] : []),
]
for (const name of cases) {
  const projectDir = path.join(output, name)
  const document = newDocument(name, 256, 256, 'picture')
  const [layer] = document.layers
  assert(layer.kind === 'image')
  if (layer.kind !== 'image') throw new Error('Expected image')
  layer.size[0] = 64
  layer.size[1] = 64
  const build = buildProject(document)
  await writeProject(projectDir, build, assetsDir)
  await fs.copyFile(
    path.join(fixtures, 'materials/picture.tex'),
    path.join(projectDir, 'materials/picture.tex'),
  )
  if (name !== 'plain') {
    await fs.mkdir(path.join(projectDir, 'models'), { recursive: true })
    if (name !== 'missing') {
      await fs.copyFile(
        path.join(fixtures, `models/${blendingModels[name] ?? name}.mdl`),
        path.join(projectDir, 'models/puppet.mdl'),
      )
    }
    await fs.writeFile(
      path.join(projectDir, 'models/picture.json'),
      makerJson({
        autosize: true,
        material: 'materials/picture.json',
        puppet: 'models/puppet.mdl',
      }),
    )
    const sceneFile = build.files.find((entry) => entry.path === 'scene.json')
    assert(sceneFile)
    const scene: { objects: Array<Record<string, unknown>> } = JSON.parse(String(sceneFile.data))
    const animationLayers = [
      {
        id: 42,
        animation: name === 'multi-tail-playback' ? 202 : 101,
        name: 'Move',
        rate: name.startsWith('blend-reference-') ? 0 : 1,
        blend: name === 'blend-reference-zero' ? 0 : name === 'blend-reference-half' ? 0.5 : 1,
        additive: false,
        visible: true,
      },
    ]
    if (name !== 'rest') scene.objects[0].animationlayers = animationLayers
    if (name === 'blend-additive-stack' || name === 'blend-override-order')
      scene.objects[0].animationlayers = [0, 1].map((index) => ({
        id: 42 + index,
        animation: index + 1,
        rate: 100,
        blend: 1,
        additive: index === 0 || name === 'blend-additive-stack',
        visible: true,
      }))
    await fs.writeFile(path.join(projectDir, 'scene.json'), makerJson(scene))
  }
  const png = await renderProject({ projectDir, assetsDir, width: 256, height: 256, settleMs: 500 })
  await fs.writeFile(path.join(output, `${name}.png`), png)
  const pixels = decodePng(png)
  assert(distinctColors(pixels) > 1, `${name} produced a blank frame`)
  assert(redBounds(pixels).count > 0, `${name} did not render the fixture image`)
  captures.set(name, pixels)
}
const baseline = captures.get('plain')
assert(baseline)
const differences = Object.fromEntries(
  cases.map((name) => {
    const pixels = captures.get(name)
    assert(pixels)
    return [name, differingShare(baseline, pixels)]
  }),
)
if (process.argv.includes('--blending')) {
  for (const [name, [shiftX, shiftY]] of Object.entries({
    'blend-reference-zero': [20, 0],
    'blend-reference-half': [10, -10],
    'blend-reference-full': [0, -20],
    'blend-additive-stack': [25, 0],
    'blend-override-order': [4, 0],
  })) {
    const pixels = captures.get(name)
    assert(pixels)
    assert.deepEqual(
      redBounds(pixels),
      {
        count: 4096,
        minX: 96 + shiftX,
        minY: 96 + shiftY,
        maxX: 159 + shiftX,
        maxY: 159 + shiftY,
      },
      `${name} violated the Linux blending contract`,
    )
  }
}
const library =
  process.env.WE_RE_RENDERER_LIBRARY ?? '/opt/linux-wallpaperengine/liblinux-wallpaperengine-lib.so'
const libraryBytes = await fs.readFile(library).catch(() => null)
const result = {
  rendererLabel: process.env.WE_RE_RENDERER_LABEL ?? 'installed',
  rendererExecutable: await resolveHostCommand('linux-wallpaperengine'),
  rendererLibrary: library,
  rendererLibrarySha256: libraryBytes
    ? createHash('sha256').update(libraryBytes).digest('hex')
    : null,
  differences,
  redBounds: Object.fromEntries([...captures].map(([name, pixels]) => [name, redBounds(pixels)])),
  differencesFromRest: Object.fromEntries(
    cases.map((name) => {
      const rest = captures.get('rest')
      const pixels = captures.get(name)
      assert(rest && pixels)
      return [name, differingShare(rest, pixels)]
    }),
  ),
}
await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
console.log(`Evidence: ${output}`)
