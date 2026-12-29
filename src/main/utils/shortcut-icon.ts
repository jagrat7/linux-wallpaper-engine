import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { app } from 'electron'
import { Effect } from 'effect'

const ICON_SIZES = ['256x256', '128x128', '96x96', '64x64', '48x48']

/** The PNG an app's `.desktop` file names, from the folders apps install theirs to. */
async function desktopIcon(file: string): Promise<string | undefined> {
  const icon = /^Icon=(.+)$/m.exec(await fs.readFile(file, 'utf8'))?.[1].trim()
  if (!icon) return undefined
  const themes = [path.join(os.homedir(), '.local/share/icons'), '/usr/share/icons'].flatMap(
    (root) => ICON_SIZES.map((size) => path.join(root, 'hicolor', size, 'apps', `${icon}.png`)),
  )
  const candidates = path.isAbsolute(icon)
    ? [icon]
    : [...themes, path.join('/usr/share/pixmaps', `${icon}.png`)]
  for (const candidate of candidates) {
    const found = await fs.access(candidate).then(
      () => true,
      () => false,
    )
    if (found && candidate.endsWith('.png')) return candidate
  }
  return undefined
}

/**
 * A PNG of the icon of the app, file or folder at `target`, for a scene to show for a user's
 * shortcut. The system's own icons are drawn to a file in the app's data folder. Null without one.
 */
export const shortcutIcon = (target: string): Effect.Effect<string | null> =>
  Effect.tryPromise(async () => {
    const named = target.endsWith('.desktop') && (await desktopIcon(target))
    if (named) return named
    const icon = await app.getFileIcon(target, { size: 'large' })
    if (icon.isEmpty()) return null
    const png = icon.toPNG()
    const folder = path.join(app.getPath('userData'), 'shortcut-icons')
    const file = path.join(folder, `${createHash('sha1').update(png).digest('hex')}.png`)
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(file, png)
    return file
  }).pipe(Effect.orElseSucceed(() => null))
