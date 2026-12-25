import type { IndexEntry } from '../index-catalog.types'
import {
  count,
  isListablePath,
  isRecord,
  isSafeCatalogPath,
  text,
  texts,
  titleFromFileName,
} from '../index-catalog.utils'

/**
 * bjarneo/wallpapers' `wallpapers.json`: an object keyed by `<tone>/<color>/<file>`.
 * Keeps the title, tone, colour, theme as the category, tags, size and the
 * 1024 px preview, and drops the rest (the generated colour themes are most of
 * the file).
 */
export function parseWallpapersJson(raw: unknown): IndexEntry[] {
  if (!isRecord(raw)) return []
  return Object.entries(raw).flatMap(([path, value]): IndexEntry[] => {
    if (!isRecord(value) || !isListablePath(path)) return []
    const preview = text(value.medium_path) ?? text(value.thumb_path)
    return [
      {
        path,
        title: text(value.title) ?? titleFromFileName(path),
        category: text(value.theme),
        tone: text(value.tone),
        color: text(value.color),
        tags: texts(value.tags),
        width: count(value.width),
        height: count(value.height),
        bytes: count(value.size_bytes),
        preview: preview && isSafeCatalogPath(preview) ? preview : undefined,
      },
    ]
  })
}
