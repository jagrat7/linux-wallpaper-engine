import * as fs from 'node:fs'
import * as path from 'node:path'
import type { TestEnv } from './test-env'

// Omarchy's themes in a test HOME, as `omarchy theme set` leaves them: the user's
// themes with their backgrounds, and the current theme's name in the state folder.

// A PNG header saying 640×480, which is all the library reads of an image
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000280000001e00802000000', 'hex')

/** Writes an image at `file`, making its folder. */
export const writeImage = (file: string): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, PNG)
  return file
}

/** Gives theme `name` these backgrounds, and answers with their paths. */
export const addOmarchyTheme = (
  env: Pick<TestEnv, 'home'>,
  name: string,
  backgrounds: readonly string[],
): string[] =>
  backgrounds.map((file) =>
    writeImage(path.join(env.home, '.config/omarchy/themes', name, 'backgrounds', file)),
  )

/** Makes `name` the current theme, by replacing its name file as `omarchy theme set` does last. */
export const setOmarchyTheme = (env: Pick<TestEnv, 'home'>, name: string): void => {
  const file = path.join(env.home, '.local/state/omarchy/current/theme.name')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${name}\n`)
}
