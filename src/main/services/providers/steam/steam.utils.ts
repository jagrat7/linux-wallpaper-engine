import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Predicate } from 'effect'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import {
  AGE_RATING_VALUES,
  AGE_RATINGS,
  type AgeRating,
  type Wallpaper,
  type WallpaperType,
} from '@wallpaperx/contracts/wallpaper'
import { readProject } from '../../../utils/wallpaper-properties'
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

/** The folders under `roots` that hold wallpapers, Workshop downloads before presets in each library. */
export const findWallpaperFolders = (roots: readonly string[]): Effect.Effect<WallpaperFolder[]> =>
  Effect.gen(function* () {
    const candidates = roots.flatMap((root) => [
      { path: path.join(root, WORKSHOP_CONTENT), preset: false },
      { path: path.join(root, PRESETS), preset: true },
    ])
    const found = yield* Effect.forEach(
      candidates,
      (folder) =>
        Effect.promise(() =>
          fs.access(folder.path).then(
            () => folder,
            () => null,
          ),
        ),
      { concurrency: 'unbounded' },
    )
    const unique = new Map<string, WallpaperFolder>()
    for (const folder of found) {
      if (folder && !unique.has(folder.path)) unique.set(folder.path, folder)
    }
    return [...unique.values()]
  })

/**
 * Every wallpaper in `folders`, in folder order. A wallpaper in two folders is
 * read from the first. Folders without a readable `project.json` are skipped.
 */
export const readWallpapers = (folders: readonly WallpaperFolder[]): Effect.Effect<Wallpaper[]> =>
  Effect.gen(function* () {
    const wallpapers: Wallpaper[] = []
    const seen = new Set<string>()

    for (const folder of folders) {
      const itemIds = yield* Effect.promise(() => fs.readdir(folder.path).catch(() => null))
      if (!itemIds) continue
      for (const itemId of itemIds) {
        if (seen.has(itemId)) continue
        const wallpaper = yield* readWallpaper(
          path.join(folder.path, itemId),
          itemId,
          folder.preset,
        )
        if (!wallpaper) continue
        wallpapers.push(wallpaper)
        seen.add(itemId)
      }
    }

    return wallpapers
  })

/**
 * One wallpaper folder, read from its `project.json`; null when that is missing or unreadable.
 * Only a Workshop download gets a `workshopId`: a preset has no item to unsubscribe from.
 */
const readWallpaper = (
  wallpaperPath: string,
  itemId: string,
  preset: boolean,
): Effect.Effect<Wallpaper | null> =>
  Effect.gen(function* () {
    const project = yield* readProject(wallpaperPath)
    const fileSize = yield* Effect.promise(() => diskUsage(wallpaperPath))
    const dateAdded = yield* Effect.promise(() =>
      fs.stat(wallpaperPath).then(
        (stat) => stat.mtimeMs,
        () => 0,
      ),
    )
    const preview = project.preview ? path.join(wallpaperPath, project.preview) : undefined

    return {
      id: itemId,
      provider: 'steam' as const,
      kind: 'wallpaper-engine' as const,
      ...(!preset && { workshopId: itemId }),
      ageRating: parseContentRating(project.contentrating),
      title: project.title ?? 'Untitled',
      author: project.author ?? (project.workshopurl ? 'Workshop' : 'Unknown'),
      type: parseWallpaperType(project.type),
      thumbnail: preview ?? '',
      previewUrl: preview,
      resolution: yield* Effect.promise(() => detectResolution(wallpaperPath)),
      fileSize,
      dateAdded,
      tags: (project.tags ?? []).filter(Predicate.isString),
      installed: true,
      path: wallpaperPath,
    }
  }).pipe(Effect.orElseSucceed(() => null))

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
