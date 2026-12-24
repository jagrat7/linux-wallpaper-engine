import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import {
  AGE_RATING_VALUES,
  AGE_RATINGS,
  type AgeRating,
  type Wallpaper,
  type WallpaperType,
} from '@wallpaperx/contracts/wallpaper'
import { playlistService } from '../../playlists/playlist'
import { detectResolution, diskUsage } from '../provider.utils'

export const NO_LIBRARY_MESSAGE = 'No Steam library with Wallpaper Engine wallpapers was found'
export const FOLDERS_MESSAGE = 'Steam finds its own library folders; none can be added or removed'
export const PRESET_REMOVE_MESSAGE = 'Presets that ship with Wallpaper Engine cannot be removed'

// Inside a Steam library: what the Workshop downloaded, and the presets Wallpaper Engine ships
const WORKSHOP_CONTENT = path.join('steamapps/workshop/content', String(WALLPAPER_ENGINE_APP_ID))
const PRESETS = 'steamapps/common/wallpaper_engine/assets/presets'

/** A folder of wallpapers: Workshop downloads, or the presets Wallpaper Engine ships. */
export interface WallpaperFolder {
  path: string
  preset: boolean
}

/**
 * Every Steam library on this machine: Steam's usual roots and Snap installs,
 * with the other libraries each one's `libraryfolders.vdf` lists.
 */
export function steamLibraryRoots(): Promise<string[]> {
  return playlistService.resolveSteamLibraryPaths()
}

/** The folders under `roots` that hold wallpapers, Workshop downloads before presets in each library. */
export async function findWallpaperFolders(roots: readonly string[]): Promise<WallpaperFolder[]> {
  const candidates = roots.flatMap((root) => [
    { path: path.join(root, WORKSHOP_CONTENT), preset: false },
    { path: path.join(root, PRESETS), preset: true },
  ])
  const found = await Promise.all(
    candidates.map((folder) =>
      fs.access(folder.path).then(
        () => folder,
        () => null,
      ),
    ),
  )
  const unique = new Map<string, WallpaperFolder>()
  for (const folder of found) {
    if (folder && !unique.has(folder.path)) unique.set(folder.path, folder)
  }
  return [...unique.values()]
}

/**
 * Every wallpaper in `folders`, in folder order. A wallpaper in two folders is
 * read from the first. Folders without a readable `project.json` are skipped.
 * A folder with the date and size it has in `saved` keeps its saved resolution,
 * unless it is or holds a link, whose target can change without either changing.
 */
export async function readWallpapers(
  folders: readonly WallpaperFolder[],
  saved: readonly Wallpaper[],
): Promise<Wallpaper[]> {
  const savedByPath = new Map(saved.map((wallpaper) => [wallpaper.path, wallpaper]))
  const wallpapers: Wallpaper[] = []
  const seen = new Set<string>()

  for (const folder of folders) {
    let itemIds: string[]
    try {
      itemIds = await fs.readdir(folder.path)
    } catch {
      continue
    }
    for (const itemId of itemIds) {
      if (seen.has(itemId)) continue
      const wallpaperPath = path.join(folder.path, itemId)
      const before = savedByPath.get(wallpaperPath)
      const wallpaper = await readWallpaper(wallpaperPath, itemId, folder.preset, before)
      if (!wallpaper) continue
      wallpapers.push(wallpaper)
      seen.add(itemId)
    }
  }

  return wallpapers
}

/**
 * One wallpaper folder, read from its `project.json`; null when that is missing or unreadable.
 * Only a Workshop download gets a `workshopId`: a preset has no item to unsubscribe from.
 */
async function readWallpaper(
  wallpaperPath: string,
  itemId: string,
  preset: boolean,
  before: Wallpaper | undefined,
): Promise<Wallpaper | null> {
  try {
    const project = JSON.parse(await fs.readFile(path.join(wallpaperPath, 'project.json'), 'utf-8'))
    const fileSize = await diskUsage(wallpaperPath)
    const dateAdded = await fs.stat(wallpaperPath).then(
      (stat) => stat.mtimeMs,
      () => 0,
    )
    const keepResolution =
      before &&
      before.resolution.width > 0 &&
      before.resolution.height > 0 &&
      before.fileSize === fileSize &&
      Math.round(before.dateAdded) === Math.round(dateAdded) &&
      !(await isOrHoldsLink(wallpaperPath))
    const preview = project.preview ? path.join(wallpaperPath, project.preview) : undefined

    return {
      id: itemId,
      provider: 'steam',
      kind: 'wallpaper-engine',
      ...(!preset && { workshopId: itemId }),
      ageRating: parseContentRating(project.contentrating),
      title: project.title ?? 'Untitled',
      author: project.author ?? (project.workshopurl ? 'Workshop' : 'Unknown'),
      type: parseWallpaperType(project.type),
      thumbnail: preview ?? '',
      previewUrl: preview,
      resolution: keepResolution ? before.resolution : await detectResolution(wallpaperPath),
      fileSize,
      dateAdded,
      tags: project.tags ?? [],
      installed: true,
      path: wallpaperPath,
    }
  } catch {
    return null
  }
}

const isOrHoldsLink = async (folder: string): Promise<boolean> =>
  (await fs.lstat(folder)).isSymbolicLink() ||
  (await fs.readdir(folder, { withFileTypes: true })).some((entry) => entry.isSymbolicLink())

export function parseWallpaperType(rawType?: string): WallpaperType {
  if (!rawType) return 'scene'
  const typeMap: Record<string, WallpaperType> = {
    scene: 'scene',
    video: 'video',
    web: 'web',
    application: 'application',
  }
  return typeMap[rawType.toLowerCase()] ?? 'scene'
}

// project.json contentrating holds the Steam rating tag (Everyone / Questionable / Mature)
export function parseContentRating(contentRating?: string): AgeRating | undefined {
  return AGE_RATING_VALUES.find((rating) => AGE_RATINGS[rating].workshopTag === contentRating)
}
