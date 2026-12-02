import type { IndexEntry } from '../index-catalog.types'
import {
  capitalize,
  count,
  isListablePath,
  isRecord,
  text,
  titleFromFileName,
} from '../index-catalog.utils'

/**
 * dharmx/walls' `docs/manifest.json`: `{ categories, files }`, each file with
 * its category folder, `alt` text, `type` and size. Leaves out videos and
 * anything with an unsafe path or an extension the image renderer cannot show.
 */
export function parseWallsManifest(raw: unknown): IndexEntry[] {
  if (!isRecord(raw) || !Array.isArray(raw.files)) return []
  return raw.files.flatMap((file): IndexEntry[] => {
    if (!isRecord(file)) return []
    const path = text(file.path)
    if (!path || !isListablePath(path)) return []
    if (file.type !== undefined && file.type !== 'image') return []
    const category = text(file.category)
    const alt = text(file.alt)
    return [
      {
        path,
        title: alt ? capitalize(alt) : titleFromFileName(path),
        category,
        tags: category ? [category] : [],
        width: count(file.width),
        height: count(file.height),
        bytes: count(file.bytes),
      },
    ]
  })
}
