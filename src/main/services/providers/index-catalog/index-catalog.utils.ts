import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Option, Schema } from 'effect'
import {
  INDEX_CATALOG_META_FOLDER,
  IndexCatalogDownloadMeta,
  type IndexCatalogId,
} from '@wallpaperx/contracts/index-catalog'
import { IMAGE_FILE_EXTENSIONS, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { parseImageHeader } from '../provider.utils'

const decodeMeta = Schema.decodeUnknownOption(Schema.fromJsonString(IndexCatalogDownloadMeta))

// How many folders deep an image may sit in a catalog's download folder
const MAX_DEPTH = 12

const isImageFile = (name: string): boolean =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === path.extname(name).toLowerCase())

/**
 * Every image an index catalog's remote downloaded into `folder`, as library
 * wallpapers of provider `id`, by `label`. An image's path in the folder is
 * its path in the catalog and the wallpaper's id. Only finished downloads
 * count: hidden files, such as part files and the `.meta` folder, are skipped.
 * The details the remote saved give the title, category and tags; an image
 * without them is still listed, by its file name. Answers none when the folder
 * is not there yet. Every folder it read, `folder` and below, comes back in
 * `read`, for the provider to watch.
 */
export async function readCatalogDownloads(
  folder: string,
  id: IndexCatalogId,
  label: string,
): Promise<{ wallpapers: Wallpaper[]; read: string[] }> {
  const files: string[] = []
  const read: string[] = []
  await collectImages(folder, [], files, read)
  const wallpapers = await Promise.all(
    files.map((file) => readDownload(folder, file, { id, label })),
  )
  return { wallpapers: wallpapers.filter((wallpaper) => wallpaper !== null), read }
}

// Adds the paths of the images under `folder`/`segments` to `files`, and each folder read to `read`
async function collectImages(
  folder: string,
  segments: string[],
  files: string[],
  read: string[],
): Promise<void> {
  const here = path.join(folder, ...segments)
  const entries = await fs.readdir(here, { withFileTypes: true }).catch(() => null)
  if (!entries) return
  read.push(here)
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const next = [...segments, entry.name]
    if (entry.isDirectory()) {
      if (next.length < MAX_DEPTH) await collectImages(folder, next, files, read)
    } else if (entry.isFile() && isImageFile(entry.name)) {
      files.push(next.join('/'))
    }
  }
}

async function readDownload(
  folder: string,
  id: string,
  catalog: { id: IndexCatalogId; label: string },
): Promise<Wallpaper | null> {
  const file = path.join(folder, id)
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return null

  const meta = await fs
    .readFile(path.join(folder, INDEX_CATALOG_META_FOLDER, `${id}.json`), 'utf-8')
    .then((text) => Option.getOrNull(decodeMeta(text)))
    .catch(() => null)
  const resolution =
    meta?.width && meta.height
      ? { width: meta.width, height: meta.height }
      : await parseImageHeader(file)

  return {
    id,
    provider: catalog.id,
    kind: 'image',
    type: 'image',
    title: meta?.title ?? path.basename(file, path.extname(file)),
    author: catalog.label,
    thumbnail: file,
    resolution: { ...resolution, label: `${resolution.width} x ${resolution.height}` },
    fileSize: stat.size,
    dateAdded: stat.mtimeMs,
    tags: meta ? [...new Set([...(meta.category ? [meta.category] : []), ...meta.tags])] : [],
    installed: true,
    path: file,
  }
}
