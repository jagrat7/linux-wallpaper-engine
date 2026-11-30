import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Option, Schema } from 'effect'
import { GIT_META_FOLDER, GIT_REPOSITORY_SLUG, GitDownloadMeta } from '@wallpaperx/contracts/git'
import { IMAGE_FILE_EXTENSIONS, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { parseImageHeader } from '../provider.utils'

const decodeMeta = Schema.decodeUnknownOption(Schema.fromJsonString(GitDownloadMeta))

// How many folders deep an image may sit in its repository
const MAX_DEPTH = 12

/**
 * `owner/name` from what the user typed: the slug, or the repository's
 * github.com address, with or without `.git`. Null when it is neither.
 */
export function normalizeRepositorySlug(input: string): string | null {
  const trimmed = input
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  const address = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+\/[^/]+)$/i.exec(trimmed)
  const slug = address ? address[1] : trimmed
  return GIT_REPOSITORY_SLUG.test(slug) ? slug : null
}

/** Whether two slugs name the same repository: GitHub ignores case. */
export const sameSlug = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

const isImageFile = (name: string): boolean =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === path.extname(name).toLowerCase())

/**
 * Every image the git remote downloaded into `folder`, as library wallpapers.
 * Images sit at `<owner>/<name>/<path>`, and that relative path is the
 * wallpaper's id, so it says which repository it came from. Only finished
 * downloads count: hidden files, such as part files and the `.meta` folder,
 * are skipped. The details the remote saved give the title, category and
 * tags; an image without them is still listed, by its file name. Answers none
 * when the folder is not there yet.
 */
export async function readGitDownloads(folder: string): Promise<Wallpaper[]> {
  const files: string[] = []
  await collectImages(folder, [], files)
  const wallpapers = await Promise.all(files.map((id) => readDownload(folder, id)))
  return wallpapers.filter((wallpaper) => wallpaper !== null)
}

// Adds the ids of the images under `folder`/`segments` to `files`
async function collectImages(folder: string, segments: string[], files: string[]): Promise<void> {
  const entries = await fs
    .readdir(path.join(folder, ...segments), { withFileTypes: true })
    .catch(() => [])
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const next = [...segments, entry.name]
    if (entry.isDirectory()) {
      if (next.length < MAX_DEPTH) await collectImages(folder, next, files)
    } else if (entry.isFile() && next.length >= 3 && isImageFile(entry.name)) {
      files.push(next.join('/'))
    }
  }
}

async function readDownload(folder: string, id: string): Promise<Wallpaper | null> {
  const file = path.join(folder, id)
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return null

  const meta = await fs
    .readFile(path.join(folder, GIT_META_FOLDER, `${id}.json`), 'utf-8')
    .then((text) => Option.getOrNull(decodeMeta(text)))
    .catch(() => null)
  const resolution =
    meta?.width && meta.height
      ? { width: meta.width, height: meta.height }
      : await parseImageHeader(file)

  return {
    id,
    provider: 'git',
    kind: 'image',
    type: 'image',
    title: meta?.title ?? path.basename(file, path.extname(file)),
    author: id.split('/').slice(0, 2).join('/'),
    thumbnail: file,
    resolution: { ...resolution, label: `${resolution.width} x ${resolution.height}` },
    fileSize: stat.size,
    dateAdded: stat.mtimeMs,
    tags: meta ? [...new Set([...(meta.category ? [meta.category] : []), ...meta.tags])] : [],
    installed: true,
    path: file,
  }
}
