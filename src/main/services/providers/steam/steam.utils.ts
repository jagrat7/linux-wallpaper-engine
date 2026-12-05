import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import { STEAM_PROJECTS_FOLDER } from '@wallpaperx/contracts/utils/wallpaper-key'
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
export const PROJECT_REMOVE_MESSAGE = 'Delete your own projects on the Create page'

// Inside a Steam library: what the Workshop downloaded, and the presets Wallpaper Engine ships
const WORKSHOP_CONTENT = path.join('steamapps/workshop/content', String(WALLPAPER_ENGINE_APP_ID))
const PRESETS = 'steamapps/common/wallpaper_engine/assets/presets'

/**
 * A folder of wallpapers: Workshop downloads, or (`preset`) wallpapers without a Workshop item,
 * the presets Wallpaper Engine ships and the scene projects its editor and the Create page save.
 */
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

/**
 * The folders under `roots` that hold wallpapers: in each library, Workshop downloads, then
 * presets, then saved projects.
 */
export async function findWallpaperFolders(roots: readonly string[]): Promise<WallpaperFolder[]> {
  const candidates = roots.flatMap((root) => [
    { path: path.join(root, WORKSHOP_CONTENT), preset: false },
    { path: path.join(root, PRESETS), preset: true },
    { path: path.join(root, STEAM_PROJECTS_FOLDER), preset: true },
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
 */
export async function readWallpapers(folders: readonly WallpaperFolder[]): Promise<Wallpaper[]> {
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
      const wallpaper = await readWallpaper(path.join(folder.path, itemId), itemId, folder.preset)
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
): Promise<Wallpaper | null> {
  try {
    const project = JSON.parse(await fs.readFile(path.join(wallpaperPath, 'project.json'), 'utf-8'))
    const fileSize = await diskUsage(wallpaperPath)
    const dateAdded = await fs.stat(wallpaperPath).then(
      (stat) => stat.mtimeMs,
      () => 0,
    )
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
      resolution: await detectResolution(wallpaperPath),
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
