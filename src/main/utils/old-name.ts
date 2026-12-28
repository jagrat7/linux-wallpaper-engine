import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { App } from 'electron'
import { Effect } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { APP_DATA_NAME } from '@wallpaperx/contracts/app'
import { escapeRegExp } from './host'

// Before it was wallpaperX the app was called Linux Wallpaper Engine and kept its files under that
// name. This moves an install over on the first start that finds them (ADR 0018). To remove it,
// delete this file, its uses in main.ts and database.migrations.ts, and what `git grep old-command`
// lists

const OLD_DATA_NAME = 'Linux Wallpaper Engine'
const OLD_CACHE_NAME = 'linux-wallpaper-engine'

type InstanceApp = Pick<
  App,
  'getPath' | 'setPath' | 'requestSingleInstanceLock' | 'releaseSingleInstanceLock'
>

const oldDataFolder = (appData: string) => path.join(appData, OLD_DATA_NAME)
const newDataFolder = (appData: string) => path.join(appData, APP_DATA_NAME)

const lstat = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false })

/** Whether the old name is only the link the move left behind, to the new folder beside it. */
const isLeftoverLink = (appData: string): boolean => {
  const old = oldDataFolder(appData)
  return (
    lstat(old)?.isSymbolicLink() === true &&
    path.resolve(appData, fs.readlinkSync(old)) === newDataFolder(appData)
  )
}

/** Whether `folder` holds anything: a file, a link or a folder that is not empty. */
const holdsData = (folder: string): boolean => {
  const stats = lstat(folder)
  return stats !== undefined && (!stats.isDirectory() || fs.readdirSync(folder).length > 0)
}

/** `folder` as it reads inside a JSON string. */
const inJson = (folder: string) => JSON.stringify(folder).slice(1, -1)

// Settings can name a folder of wallpapers inside the data folder. The new file replaces the old
// one whole, so a start cut short never leaves half of it
const repointSettings = (appData: string) => {
  const [from, to] = [oldDataFolder(appData), newDataFolder(appData)]
  const file = path.join(to, 'settings.json')
  if (!fs.existsSync(file)) return
  const saved = fs.readFileSync(file, 'utf8')
  const moved = saved.replace(new RegExp(`${escapeRegExp(inJson(from))}(?=[/"])`, 'g'), () =>
    inJson(to),
  )
  if (moved === saved) return
  const target = fs.realpathSync(file)
  fs.writeFileSync(`${target}.moving`, moved)
  fs.renameSync(`${target}.moving`, target)
}

/** Runs `run` and answers whether it worked. A failure is logged and never keeps the app closed. */
const attempt = (what: string, run: () => void) =>
  Effect.try({ try: run, catch: (error) => error }).pipe(
    Effect.as(true),
    Effect.catch((error) => Effect.logError(`${what} failed:`, error).pipe(Effect.as(false))),
  )

/**
 * Gives the old data folder its new name and answers the folder to use. One rename, so it is
 * either moved whole or not at all. A new folder with anything in it is kept, and the old one is
 * left as it is. When the rename fails, as across file systems, the old folder stays in use.
 */
const moveDataFolder = (appData: string) =>
  Effect.gen(function* () {
    const [from, to] = [oldDataFolder(appData), newDataFolder(appData)]
    if (holdsData(to)) return to
    if (!(yield* attempt('Renaming the data folder', () => fs.renameSync(from, to)))) return from
    // For what still has a path under the old name: the version that is quitting after it updated
    // itself, or a program drawing a wallpaper. The next start removes it
    yield* attempt('Linking the old name to the data folder', () =>
      fs.symlinkSync(APP_DATA_NAME, from),
    )
    return to
  })

/** An enabled autostart entry gets its new name. main.ts then rewrites or deletes it to match the settings. */
const moveAutostart = (home: string) => {
  const folder = path.join(home, '.config', 'autostart')
  const [from, to] = [OLD_DATA_NAME, APP_DATA_NAME].map((name) =>
    path.join(folder, `${name}.desktop`),
  )
  if (!lstat(from)) return
  if (lstat(to)) fs.rmSync(from)
  else fs.renameSync(from, to)
}

const cacheRoot = () => process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache')

/** awww's cache, emptied before each use, and the AppImage updater's downloads: nothing to keep. */
const removeCaches = () => {
  for (const name of [OLD_CACHE_NAME, `${OLD_CACHE_NAME}-updater`]) {
    fs.rmSync(path.join(cacheRoot(), name), { recursive: true, force: true })
  }
}

// A crashed run leaves swaybg or awww drawing. The app finds them again by the image's path or by
// awww's namespace, a hash of its cache folder, and both have changed
const stopLeftoverDrawers = (appData: string) => {
  const namespace = createHash('sha256')
    .update(path.join(cacheRoot(), OLD_CACHE_NAME))
    .digest('hex')
    .slice(0, 8)
  for (const pattern of [
    `^swaybg .*--image ${escapeRegExp(oldDataFolder(appData))}/`,
    `^awww-daemon --namespace wallpaperx-${namespace} `,
  ]) {
    try {
      execFileSync('pkill', ['-f', pattern], { stdio: 'ignore' })
    } catch {
      // Nothing matched
    }
  }
}

/**
 * Points `app` at its data folder and takes the single-instance lock there, moving the folder
 * from its old name first. Answers false when another instance has it, which is then shown
 * `launch`. A version from before the rename locks the old folder, so that lock is taken first:
 * one still running keeps its data and its screens until it quits.
 */
export const claimDataFolder = Effect.fnUntraced(function* (
  app: InstanceApp,
  launch: Record<string, unknown>,
) {
  const appData = app.getPath('appData')
  const old = oldDataFolder(appData)
  const linked = isLeftoverLink(appData)
  let folder = newDataFolder(appData)

  if (!linked && fs.existsSync(old)) {
    app.setPath('userData', old)
    if (!app.requestSingleInstanceLock(launch)) return false
    folder = yield* moveDataFolder(appData)
    app.releaseSingleInstanceLock()
  }

  app.setPath('userData', folder)
  if (!app.requestSingleInstanceLock(launch)) return false

  // Unless the old folder is still there, with data of its own
  if (linked || isLeftoverLink(appData) || !fs.existsSync(old)) {
    yield* attempt('Updating the paths in the settings', () => repointSettings(appData))
  }
  if (linked) yield* attempt('Removing the link to the data folder', () => fs.unlinkSync(old))
  else if (isLeftoverLink(appData)) {
    yield* attempt('Stopping leftover wallpapers', () => stopLeftoverDrawers(appData))
  }
  yield* attempt('Renaming the autostart entry', () => moveAutostart(app.getPath('home')))
  yield* attempt('Removing the old caches', removeCaches)
  return true
})

/**
 * Rewrites every path into the old data folder that the database in `folder` holds, whichever
 * table it is in: wallpaper files, previews, ids of local wallpapers. Undefined, so it stays owed,
 * while the old folder is still in place: it keeps its files, so their paths and ids stay true.
 */
export const repointDatabase = (folder: string) => {
  const appData = path.dirname(folder)
  const old = oldDataFolder(appData)
  if (lstat(old) && !isLeftoverLink(appData)) return undefined
  const [from, to] = [`${old}/`, `${folder}/`]
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    // An id and the rows that point at it change in separate statements
    yield* sql`PRAGMA defer_foreign_keys = ON`
    const columns = yield* sql<{ table: string; column: string }>`
      SELECT tables.name AS "table", columns.name AS "column"
      FROM sqlite_master AS tables, pragma_table_info(tables.name) AS columns
      WHERE tables.type = 'table' AND tables.name NOT LIKE 'sqlite_%' AND columns.type = 'TEXT'
    `
    for (const { table, column } of columns) {
      yield* sql`
        UPDATE ${sql(table)} SET ${sql(column)} = replace(${sql(column)}, ${from}, ${to})
        WHERE instr(${sql(column)}, ${from}) > 0
      `
    }
  })
}
