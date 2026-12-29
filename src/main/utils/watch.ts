import { statSync, watch, type FSWatcher } from 'node:fs'
import * as path from 'node:path'

const isFolder = (target: string): boolean => {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

/**
 * The folders to watch for a change of `targets`, each with the entries that
 * matter in it, or `all`. A target that is a folder is watched inside. Every
 * target is watched from the folder it is in too, or while that is missing, from
 * the nearest one that exists, for the next folder on the way.
 */
const watchPoints = (targets: readonly string[]): Map<string, Set<string> | 'all'> => {
  const points = new Map<string, Set<string> | 'all'>()
  for (const target of targets) {
    let entry = path.basename(target)
    let folder = path.dirname(target)
    while (!isFolder(folder) && folder !== path.dirname(folder)) {
      entry = path.basename(folder)
      folder = path.dirname(folder)
    }
    const entries = points.get(folder) ?? new Set()
    points.set(folder, entries === 'all' ? entries : entries.add(entry))
  }
  for (const target of targets) if (isFolder(target)) points.set(target, 'all')
  return points
}

const sameWatch = (a: ReadonlyMap<string, unknown>, b: ReadonlyMap<string, unknown>): boolean =>
  a.size === b.size && [...a.keys()].every((folder) => b.has(folder))

/**
 * Runs `onChange` when one of `targets`, files or folders, changes, is replaced,
 * goes or appears, also when the folders it is in do not exist yet. A folder that
 * cannot be watched goes to `onError`, and the others are watched on. Returns
 * what closes the watches.
 */
export const watchPaths = (
  targets: readonly string[],
  onChange: () => void,
  onError: (error: unknown) => void = () => {},
): (() => void) => {
  let watchers: FSWatcher[] = []
  const close = () => {
    for (const watcher of watchers) watcher.close()
    watchers = []
  }
  const open = () => {
    close()
    const points = watchPoints(targets)
    for (const [folder, entries] of points) {
      try {
        const watcher = watch(folder, (event, entry) => {
          const named = entry === null || (entries !== 'all' && entries.has(entry))
          // A folder on the way can have come, gone or been replaced
          if (named && event === 'rename') open()
          if (named || entries === 'all') onChange()
        })
        watcher.on('error', (error) => {
          watcher.close()
          onError(error)
        })
        watchers.push(watcher)
      } catch (error) {
        onError(error)
      }
    }
    // A folder made since the points were read has nobody watching inside it
    if (!sameWatch(points, watchPoints(targets))) open()
  }
  open()
  return close
}
