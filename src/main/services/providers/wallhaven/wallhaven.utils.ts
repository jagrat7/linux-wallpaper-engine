import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Option, Schema } from 'effect'
import {
  WALLHAVEN_META_FOLDER,
  WallhavenDownloadMeta,
  parseWallhavenFileName,
} from '@wallpaperx/contracts/wallhaven'
import type { AgeRating, Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { parseImageHeader } from '../provider.utils'

const decodeMeta = Schema.decodeUnknownOption(Schema.fromJsonString(WallhavenDownloadMeta))

const PURITY_AGE_RATINGS: Record<string, AgeRating> = { sfw: 'g', sketchy: 'pg13', nsfw: 'r' }

/**
 * Every wallpaper the Wallhaven remote downloaded into `folder`, as library
 * wallpapers. Only finished downloads count: a part file is hidden, and a file
 * not named `wallhaven-<id>.<ext>` is skipped. The details the remote saved in
 * `.meta` give the title, uploader and tags; an image without them is still
 * listed, by its id. Answers none when the folder is not there yet.
 */
export async function readDownloads(folder: string): Promise<Wallpaper[]> {
  const names = await fs.readdir(folder).catch(() => [])
  const wallpapers = await Promise.all(
    names.map(async (name) => {
      const id = parseWallhavenFileName(name)
      return id ? readDownload(folder, name, id) : null
    }),
  )
  return wallpapers.filter((wallpaper) => wallpaper !== null)
}

async function readDownload(folder: string, name: string, id: string): Promise<Wallpaper | null> {
  const file = path.join(folder, name)
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return null

  const meta = await fs
    .readFile(path.join(folder, WALLHAVEN_META_FOLDER, `${id}.json`), 'utf-8')
    .then((text) => Option.getOrNull(decodeMeta(text)))
    .catch(() => null)
  const resolution =
    meta && meta.width > 0 && meta.height > 0
      ? { width: meta.width, height: meta.height }
      : await parseImageHeader(file)

  return {
    id,
    provider: 'wallhaven',
    kind: 'image',
    type: 'image',
    title: meta && meta.tags.length > 0 ? meta.tags.slice(0, 3).join(', ') : `Wallhaven ${id}`,
    author: meta?.uploader ?? 'Wallhaven',
    ageRating: meta?.purity ? PURITY_AGE_RATINGS[meta.purity] : undefined,
    thumbnail: file,
    resolution: { ...resolution, label: `${resolution.width} x ${resolution.height}` },
    fileSize: stat.size,
    dateAdded: stat.mtimeMs,
    tags: meta ? [...meta.tags] : [],
    installed: true,
    path: file,
  }
}

export const FOLDERS_MESSAGE =
  'Wallhaven downloads into a folder the app manages; none can be added or removed'
