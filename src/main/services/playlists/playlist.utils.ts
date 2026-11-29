import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { glob } from 'glob'
import { CACHE_TTL, STEAM_ROOT_PATHS } from '@wallpaperx/contracts/app'

let steamLibraryPathsCache: { value: string[]; timestamp: number; key: string } | null = null

// Steam installed as a Snap keeps its root in the Snap's home
const SNAP_STEAM_ROOTS = '.local/share/Steam'

const expandHome = (basePath: string) =>
  basePath.startsWith('~') ? path.join(process.env.HOME ?? '', basePath.slice(1)) : basePath

/** Steam's usual roots, and the roots of Snap installs. */
async function steamRoots(): Promise<string[]> {
  const snapRoots = await glob(path.join(process.env.HOME ?? '', 'snap/steam/*', SNAP_STEAM_ROOTS))
  return [...STEAM_ROOT_PATHS.map(expandHome), ...snapRoots.toSorted()]
}

/**
 * Every Steam library under `basePaths`, or by default under Steam's usual roots
 * and Snap installs: each root, and the libraries its `libraryfolders.vdf` lists.
 */
export async function resolveSteamLibraryPaths(basePaths?: readonly string[]): Promise<string[]> {
  const roots = basePaths ? basePaths.map(expandHome) : await steamRoots()
  const key = roots.join('\0')
  if (
    steamLibraryPathsCache?.key === key &&
    Date.now() - steamLibraryPathsCache.timestamp <= CACHE_TTL
  ) {
    return steamLibraryPathsCache.value
  }

  const libraries = new Set<string>()

  for (const expanded of roots) {
    libraries.add(expanded)

    const libraryFoldersPath = path.join(expanded, 'steamapps/libraryfolders.vdf')
    try {
      const data = await fs.readFile(libraryFoldersPath, 'utf-8')
      const matches = data.matchAll(/"path"\s+"([^"]+)"/g)
      for (const match of matches) {
        libraries.add(match[1].replace(/\\\\/g, '\\'))
      }
    } catch {
      /* path may not be a Steam root */
    }
  }

  const value = [...libraries]
  steamLibraryPathsCache = { value, timestamp: Date.now(), key }
  return value
}

export async function resolveWallpaperEngineAssetsDir(
  basePaths?: string[],
): Promise<string | null> {
  const steamLibraryPaths = await resolveSteamLibraryPaths(basePaths)

  for (const steamLibraryPath of steamLibraryPaths) {
    const assetsDir = path.join(steamLibraryPath, 'steamapps/common/wallpaper_engine/assets')
    try {
      await fs.access(assetsDir)
      return assetsDir
    } catch {
      /* path doesn't exist */
    }
  }

  return null
}
