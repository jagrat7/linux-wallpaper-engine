import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { glob } from 'glob'
import { WALLPAPER_ENGINE_APP_ID } from '../../../../shared/contracts/app'
import {
  AGE_RATING_VALUES,
  AGE_RATINGS,
  type AgeRating,
  type Wallpaper,
  type WallpaperType,
} from '../../../../shared/contracts/wallpaper'
import { playlistService } from '../../playlists/playlist'
import { detectResolution, diskUsage, expandPath } from '../provider.utils'

// Inside a Steam library: what the Workshop downloaded, and the presets Wallpaper Engine ships
const WORKSHOP_CONTENT = path.join('steamapps/workshop/content', String(WALLPAPER_ENGINE_APP_ID))
const PRESETS = 'steamapps/common/wallpaper_engine/assets/presets'
const SNAP_STEAM_ROOTS = '~/snap/steam/*/.local/share/Steam'

/** Every Steam library on this machine: Steam's own, the ones `libraryfolders.vdf` lists, and Snap installs. */
export async function steamLibraryRoots(): Promise<string[]> {
  const snapRoots = await glob(expandPath(SNAP_STEAM_ROOTS))
  return [...(await playlistService.resolveSteamLibraryPaths()), ...snapRoots]
}

/** The folders under `roots` that hold wallpapers, Workshop downloads before presets in each library. */
export async function findWallpaperFolders(roots: readonly string[]): Promise<string[]> {
  const candidates = roots.flatMap((root) => [
    path.join(root, WORKSHOP_CONTENT),
    path.join(root, PRESETS),
  ])
  const found = await Promise.all(
    candidates.map((folder) =>
      fs.access(folder).then(
        () => folder,
        () => null,
      ),
    ),
  )
  return [...new Set(found.filter((folder) => folder !== null))]
}

/**
 * Every wallpaper in `folders`, in folder order. A wallpaper in two folders is
 * read from the first. Folders without a readable `project.json` are skipped.
 */
export async function readWallpapers(folders: readonly string[]): Promise<Wallpaper[]> {
  const wallpapers: Wallpaper[] = []
  const seen = new Set<string>()

  for (const folder of folders) {
    let itemIds: string[]
    try {
      itemIds = await fs.readdir(folder)
    } catch {
      continue
    }
    for (const itemId of itemIds) {
      if (seen.has(itemId)) continue
      const wallpaper = await readWallpaper(path.join(folder, itemId), itemId)
      if (!wallpaper) continue
      wallpapers.push(wallpaper)
      seen.add(itemId)
    }
  }

  return wallpapers
}

/** One wallpaper folder, read from its `project.json`; null when that is missing or unreadable. */
async function readWallpaper(wallpaperPath: string, itemId: string): Promise<Wallpaper | null> {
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
      workshopId: itemId,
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
