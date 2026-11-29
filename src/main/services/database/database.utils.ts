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
