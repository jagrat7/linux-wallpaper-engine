// Renders every catalog effect once, alone and with its default settings, on a test picture
// and records how linux-wallpaperengine handles it. Nothing is applied to a screen: each
// render is the renderer's screenshot mode in a window of its own.
//
//   bun dev/maker/sweep.ts [--only pulse,blur] [--keep <dir>]
//
// Writes scripts/maker-support.json; rerun scripts/maker-catalog.ts afterwards to fold the
// result into the catalog. --keep saves the captures as PNGs for a look.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MAKER_EFFECTS,
  nextMakerId,
  type MakerEffectSupport,
} from '../../src/shared/constants/maker.ts'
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
const texture = encodeTex({
  width: WIDTH,
  height: HEIGHT,
  rgba: testPicture(WIDTH, HEIGHT),
  flags: TEX_FLAGS.clampUvs,
})

async function capture(name: string, effect?: string): Promise<Pixels> {
  const projectDir = join(scratch, name)
  const document = newDocument(name, WIDTH, HEIGHT)
  const [layer] = document.layers
  if (effect && layer.kind === 'image') {
    layer.effects.push({ id: nextMakerId(document), effect, visible: true, values: {} })
  }
  await writeProject(projectDir, buildProject(document), assetsDir)
  writeFileSync(join(projectDir, 'materials/background.tex'), texture)
  const png = await renderProject({ projectDir, assetsDir, width: WIDTH / 2, height: HEIGHT / 2 })
  if (keep) writeFileSync(join(keep, `${name}.png`), png)
  return decodePng(png)
}

const baseline = await capture('baseline')
console.log(`baseline ${baseline.width}x${baseline.height}, ${distinctColors(baseline)} colours`)

const support: Record<string, MakerEffectSupport> = existsSync(OUT)
  ? JSON.parse(readFileSync(OUT, 'utf8'))
  : {}

for (const effect of MAKER_EFFECTS) {
  if (only && !only.includes(effect.id)) continue
  let verdict: MakerEffectSupport
  let detail: string
  try {
    const pixels = await capture(effect.id, effect.id)
    const colours = distinctColors(pixels)
    const changed = differingShare(baseline, pixels, 3)
    detail = `${colours} colours, ${(changed * 100).toFixed(1)}% changed`
    if (colours <= 2) verdict = 'broken'
    else verdict = changed < 0.005 ? 'neutral' : 'works'
  } catch (error) {
    verdict = 'broken'
    detail = error instanceof Error ? error.message.split('\n')[0] : String(error)
  }
  support[effect.id] = verdict
  console.log(`${effect.id.padEnd(22)} ${verdict.padEnd(12)} ${detail}`)
}

rmSync(scratch, { recursive: true, force: true })
writeFileSync(OUT, `${JSON.stringify(support, null, 2)}\n`)
