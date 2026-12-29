/**
 * Draws installed Workshop scenes, then the copies Create makes of them, and compares the frames.
 * The original is drawn twice, as most scenes move and particles start at random: the copy should
 * differ from it no more than it differs from itself. The Workshop items are only read.
 *
 *   bun dev/maker/open-render.ts <output folder> <seconds to spend> <item id>...
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { openWallpaper } from '../../src/main/utils/maker-open'
import { buildProject, renderProject, writeProject } from '../../src/main/utils/maker-project'
import { decodePng, differingShare } from './png'

const steam = path.join(os.homedir(), '.local/share/Steam/steamapps')
const assetsDir = path.join(steam, 'common/wallpaper_engine/assets')
const [output, budget, ...items] = process.argv.slice(2)
const deadline = Date.now() + Number(budget) * 1000

for (const item of items) {
  if (Date.now() > deadline) {
    console.log(`${item} not drawn, out of time`)
    continue
  }
  const from = path.join(steam, 'workshop/content/431960', item)
  const dir = path.join(output, item)
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(dir, { recursive: true })
  try {
    const { document, original } = await openWallpaper(from, dir)
    await writeProject(dir, buildProject(document, undefined, 'linux', original), assetsDir)
    const draw = async (projectDir: string, name: string) => {
      const size = { width: 480, height: 270, headless: true, settleMs: 1000 }
      const png = await renderProject({ projectDir, assetsDir, ...size })
      await fs.writeFile(path.join(output, `${item}-${name}.png`), png)
      return decodePng(png)
    }
    const first = await draw(from, 'original')
    const again = await draw(from, 'original-again')
    const copy = await draw(dir, 'copy')
    const percent = (share: number) => `${(share * 100).toFixed(2)}%`
    console.log(
      `${item} itself ${percent(differingShare(first, again))} copy ${percent(differingShare(first, copy))} “${document.title}”`,
    )
  } catch (error) {
    console.log(`${item} failed: ${error instanceof Error ? error.message.slice(0, 300) : ''}`)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
