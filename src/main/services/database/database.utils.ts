import * as path from 'node:path'

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26
const DAMAGED_SQLITE_CODES = new Set([SQLITE_CORRUPT, SQLITE_NOTADB])
const primarySqliteCode = (extendedCode: number) => extendedCode & 0xff

/** The highest id among migration keys such as `0002_overrides`, or 0 when there are none. */
export function latestMigrationId(keys: readonly string[]): number {
  let latest = 0
  for (const key of keys) {
    const id = Number(/^(\d+)_/.exec(key)?.[1] ?? 0)
    if (id > latest) latest = id
  }
  return latest
}

/** Where the copy of `filename` taken before migrating to `version` goes. */
export const backupPath = (filename: string, version: number): string =>
  `${filename}.before-${String(version).padStart(4, '0')}.bak`

/** Whether an error, or any error it was caused by, says the file is damaged or is not SQLite. */
export function isDamagedDatabase(error: unknown): boolean {
  const seen = new Set<unknown>()
  const queue: unknown[] = [error]
  while (queue.length > 0) {
    const current = queue.shift()
    if (typeof current !== 'object' || current === null || seen.has(current)) continue
    seen.add(current)
    const { errcode, cause, reason } = current as {
      errcode?: unknown
      cause?: unknown
      reason?: unknown
    }
    if (typeof errcode === 'number' && DAMAGED_SQLITE_CODES.has(primarySqliteCode(errcode)))
      return true
    queue.push(cause, reason)
  }
  return false
}

// The two Steam folders the app has ever read wallpapers from, as they sat in a saved path
const STEAM_WALLPAPER_PARENTS = [
  'steamapps/workshop/content/431960',
  'steamapps/common/wallpaper_engine/assets/presets',
]

/**
 * The Steam provider's id for a wallpaper folder path the app saved before the
 * database, such as `…/workshop/content/431960/3785631484` → `3785631484`. Reads
 * the path only, never the disk. Null when the path is not a Workshop download
 * or a Wallpaper Engine preset folder.
 */
export function steamWallpaperId(savedPath: string): string | null {
  const folder = path.normalize(savedPath).replace(/\/+$/, '')
  const id = path.basename(folder)
  const parent = path.dirname(folder)
  if (!path.isAbsolute(folder) || !id || id === '..') return null
  return STEAM_WALLPAPER_PARENTS.some((known) => parent.endsWith(`/${known}`)) ? id : null
}
