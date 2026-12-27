// Renders every catalog effect once, alone and with its default settings, on a test picture
// and records how linux-wallpaperengine handles it. Nothing is applied to a screen: each
// render is the renderer's headless screenshot mode.
//
//   bun dev/maker/sweep.ts [--effects 1 | --particles 1] [--only pulse,snow-1] [--keep <dir>]
//
// Writes scripts/maker-support.json; rerun scripts/maker-catalog.ts afterwards to fold the
// result into the catalog. --keep saves the captures as PNGs for a look.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAKER_EFFECTS,
  MAKER_PARTICLE_PRESETS,
  nextMakerId,
  type MakerEffectSupport,
} from '@wallpaperx/contracts/maker'
import {
  buildProject,
  newDocument,
  renderProject,
  writeProject,
} from '../../src/main/utils/maker-project.ts'
import { encodeTex, TEX_FLAGS } from '../../src/main/utils/tex.ts'
import { decodePng, differingShare, distinctColors, testPicture, type Pixels } from './png.ts'

const WIDTH = 960
const HEIGHT = 540
const OUT = join(import.meta.dirname, '../../scripts/maker-support.json')
const assetsDir = join(homedir(), '.local/share/Steam/steamapps/common/wallpaper_engine/assets')

const flag = (name: string) => {
  const index = process.argv.indexOf(name)
  return index > 0 ? process.argv[index + 1] : undefined
}
const only = flag('--only')?.split(',')
const keep = flag('--keep')
if (keep) mkdirSync(keep, { recursive: true })

const scratch = mkdtempSync(join(tmpdir(), 'lwe-maker-sweep-'))
const picture = testPicture(WIDTH, HEIGHT)
const encode = (rgba: Uint8Array) =>
  encodeTex({ width: WIDTH, height: HEIGHT, rgba, flags: TEX_FLAGS.clampUvs })
const texture = encode(picture)
const otherTexture = encode(picture.map((value, index) => (index % 4 === 3 ? value : 255 - value)))

// A second picture, for the effects that draw one plain colour until they are given one
const OTHER = 'other'
const INPUTS: Record<string, Record<string, string>> = { blendgradient: { texture_1: OTHER } }

type Target = { effect: string } | { preset: string }

async function capture(name: string, target?: Target): Promise<Pixels> {
  const projectDir = join(scratch, name)
  const document = newDocument(name, WIDTH, HEIGHT)
  const [layer] = document.layers
  if (target && 'effect' in target && layer.kind === 'image') {
    layer.effects.push({
      id: nextMakerId(document),
      effect: target.effect,
      visible: true,
      values: INPUTS[target.effect] ?? {},
    })
  }
  if (target && 'preset' in target) {
    document.layers.push({
      kind: 'particle',
      id: nextMakerId(document),
      name,
      visible: true,
      origin: [WIDTH / 2, HEIGHT / 2],
      preset: target.preset,
    })
  }
  await writeProject(projectDir, buildProject(document), assetsDir)
  writeFileSync(join(projectDir, 'materials/background.tex'), texture)
  writeFileSync(join(projectDir, `materials/${OTHER}.tex`), otherTexture)
  const png = await renderProject({
    projectDir,
    assetsDir,
    width: WIDTH / 2,
    height: HEIGHT / 2,
    headless: true,
    settleMs: target && 'preset' in target ? 2500 : 500,
  })
  if (keep) writeFileSync(join(keep, `${name}.png`), png)
  return decodePng(png)
}

const baseline = await capture('baseline')
console.log(`baseline ${baseline.width}x${baseline.height}, ${distinctColors(baseline)} colours`)

interface Support {
  effects: Record<string, MakerEffectSupport>
  particles: Record<string, MakerEffectSupport>
}
const support: Support = existsSync(OUT)
  ? JSON.parse(readFileSync(OUT, 'utf8'))
  : { effects: {}, particles: {} }

// A particle system covers little of the frame, so it counts as visible much sooner
async function verdict(name: string, target: Target, visibleShare: number) {
  try {
    const pixels = await capture(name, target)
    const colours = distinctColors(pixels)
    const changed = differingShare(baseline, pixels, 3)
    const detail = `${colours} colours, ${(changed * 100).toFixed(2)}% changed`
    if (colours <= 2) return { support: 'broken' as const, detail }
    return { support: changed < visibleShare ? ('neutral' as const) : ('works' as const), detail }
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] : String(error)
    return { support: 'broken' as const, detail }
  }
}

/** Runs `each` on every item, a few at once: a renderer mostly waits for its scene to settle. */
async function sweep<A>(items: readonly A[], each: (item: A) => Promise<void>) {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) await each(item)
    }),
  )
}

if (!flag('--particles')) {
  await sweep(MAKER_EFFECTS, async (effect) => {
    if (only && !only.includes(effect.id)) return
    const result = await verdict(effect.id, { effect: effect.id }, 0.005)
    support.effects[effect.id] = result.support
    console.log(`${effect.id.padEnd(22)} ${result.support.padEnd(8)} ${result.detail}`)
  })
}
if (!flag('--effects')) {
  await sweep(MAKER_PARTICLE_PRESETS, async (preset) => {
    if (only && !only.includes(preset.id)) return
    const result = await verdict(preset.id, { preset: preset.id }, 0.0005)
    support.particles[preset.id] = result.support
    console.log(`${preset.id.padEnd(22)} ${result.support.padEnd(8)} ${result.detail}`)
  })
}

// Finished in any order, but saved in the catalog's
const inOrder = (results: Record<string, MakerEffectSupport>, known: readonly { id: string }[]) =>
  Object.fromEntries(known.flatMap(({ id }) => (results[id] ? [[id, results[id]]] : [])))
support.effects = inOrder(support.effects, MAKER_EFFECTS)
support.particles = inOrder(support.particles, MAKER_PARTICLE_PRESETS)

rmSync(scratch, { recursive: true, force: true })
writeFileSync(OUT, `${JSON.stringify(support, null, 2)}\n`)
