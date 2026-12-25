import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { IMAGE_FILE_EXTENSIONS, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { expandPath, parseImageHeader } from '../provider.utils'
import type { SettingsService } from '../../settings'
import type { FolderList } from './local.types'

// How many folders deep a scan looks below each folder the user added, so adding `~` stays bounded
const MAX_DEPTH = 8
// How many images a scan reads at once, so a large folder never runs out of file handles
const READ_BATCH = 64

/**
 * `input` as the absolute path the folder list holds: `~` expanded, `.` and `..`
 * resolved, no trailing slash. Spaces are kept, since a folder's name can end in one.
 */
export const normalizeFolder = (input: string): string => path.resolve(expandPath(input))

/** Whether `file` has an extension in `IMAGE_FILE_EXTENSIONS`, ignoring case. */
export const isImageFile = (file: string): boolean =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === path.extname(file).toLowerCase())

/**
 * The folder to add for `input`: the folder itself, or the folder a file is in.
 * An error when the path is not absolute, or nothing is there.
 */
export async function folderToAdd(input: string): Promise<{ folder: string } | { error: string }> {
  if (!input.startsWith('/') && !input.startsWith('~')) {
    return { error: `Use a full path, such as ~/Pictures: ${input}` }
  }
  const target = normalizeFolder(input)
  const stat = await fs.stat(target).catch(() => null)
  if (!stat) return { error: `Nothing is at ${target}` }
  if (stat.isDirectory()) return { folder: target }
  if (stat.isFile()) return { folder: path.dirname(target) }
  return { error: `${target} is not a folder or a file` }
}

/**
 * Every image in `folders` and the folders below them, each once, as library
 * wallpapers. A folder or file whose name starts with a dot is skipped, as is a
 * link to a folder. The folders it could not read come back in `missing`, and
 * every folder it did read, added or below one, in `read`.
 */
export async function readFolders(
  folders: readonly string[],
): Promise<{ wallpapers: Wallpaper[]; missing: string[]; read: string[] }> {
  const files = new Set<string>()
  const missing: string[] = []
  const read = new Set<string>()
  for (const folder of folders) {
    if (!(await collectImages(folder, 0, files, read))) missing.push(folder)
  }
  const wallpapers: Wallpaper[] = []
  const queue = [...files]
  for (let start = 0; start < queue.length; start += READ_BATCH) {
    const batch = await Promise.all(queue.slice(start, start + READ_BATCH).map(readImage))
    for (const wallpaper of batch) if (wallpaper) wallpapers.push(wallpaper)
  }
  return { wallpapers, missing, read: [...read] }
}

// Adds the images in `folder` and below to `files`, and each folder read to `read`.
// False when `folder` cannot be read
async function collectImages(
  folder: string,
  depth: number,
  files: Set<string>,
  read: Set<string>,
): Promise<boolean> {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => null)
  if (!entries) return false
  read.add(folder)
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const entryPath = path.join(folder, entry.name)
    if (entry.isDirectory()) {
      if (depth < MAX_DEPTH) await collectImages(entryPath, depth + 1, files, read)
    } else if ((entry.isFile() || entry.isSymbolicLink()) && isImageFile(entry.name)) {
      files.add(entryPath)
    }
  }
  return true
}

/**
 * One image as a library wallpaper. Its id is its absolute path, so the id says
 * which folder it came from. Null when it is not a file, such as a broken link,
 * or the user cannot read it, since nothing could show it.
 */
async function readImage(file: string): Promise<Wallpaper | null> {
  const stat = await fs.stat(file).catch(() => null)
  if (!stat?.isFile()) return null
  if (
    !(await fs.access(file, fs.constants.R_OK).then(
      () => true,
      () => false,
    ))
  )
    return null
  return {
    id: file,
    provider: 'local',
    kind: 'image',
    type: 'image',
    title: path.basename(file, path.extname(file)),
    author: path.basename(path.dirname(file)),
    thumbnail: file,
    resolution: await parseImageHeader(file),
    fileSize: stat.size,
    dateAdded: stat.mtimeMs,
    tags: [],
    installed: true,
    path: file,
  }
}

export const NO_FOLDERS_MESSAGE = 'No folders added yet'

export const NOT_IN_LIBRARY_MESSAGE = 'This image is not in a folder the app reads'

/** Moves `file` to the desktop's trash. Electron loads on first use, so modules that read the library load without it. */
export const moveToTrash = async (file: string): Promise<void> =>
  (await import('electron')).shell.trashItem(file)

/** The `localFolders` setting. */
export const settingsFolders = (settings: SettingsService['Service']): FolderList => ({
  read: () => settings.getSetting('localFolders') ?? [],
  write: (folders) => settings.setSetting('localFolders', folders),
})
