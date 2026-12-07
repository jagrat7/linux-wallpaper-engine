import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { randomInt } from 'node:crypto'
import { glob } from 'glob'
import { Effect, Predicate } from 'effect'
import { CACHE_TTL, STEAM_ROOT_PATHS } from '@wallpaperx/contracts/app'
import type { PlaylistOrder, SteamConfig, SteamPlaylist } from '@wallpaperx/contracts/playlist'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { PlaylistRejected } from './playlist.sql'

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

const DEFAULT_CONFIG: SteamConfig = {
  steamuser: {
    general: { playlists: [] },
    wallpaperconfig: { selectedwallpapers: {} },
  },
}

export async function findSteamConfigPath(): Promise<string | null> {
  const steamLibraryPaths = await resolveSteamLibraryPaths()

  for (const steamLibraryPath of steamLibraryPaths) {
    const configPath = path.join(steamLibraryPath, 'steamapps/common/wallpaper_engine/config.json')
    try {
      await fs.access(configPath)
      return configPath
    } catch {
      // Continue searching
    }
  }
  return null
}

export async function ensureSteamConfigPath(): Promise<string> {
  const existing = await findSteamConfigPath()
  if (existing) return existing

  const steamLibraryPaths = await resolveSteamLibraryPaths()

  for (const steamLibraryPath of steamLibraryPaths) {
    const configDir = path.join(steamLibraryPath, 'steamapps/common/wallpaper_engine')
    const configPath = path.join(configDir, 'config.json')

    try {
      await fs.mkdir(configDir, { recursive: true })
      await fs.writeFile(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2))
      return configPath
    } catch {
      // Continue to next path
    }
  }

  throw new Error('Could not find or create Wallpaper Engine config.json')
}

export async function readSteamConfig(configPath: string): Promise<SteamConfig> {
  try {
    const content = await fs.readFile(configPath, 'utf-8')
    const parsed = JSON.parse(content)
    // Normalise structure so callers can always assume keys are present
    parsed.steamuser ??= DEFAULT_CONFIG.steamuser
    parsed.steamuser.general ??= { playlists: [] }
    parsed.steamuser.general.playlists ??= []
    return parsed
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return structuredClone(DEFAULT_CONFIG)
    }
    throw error
  }
}

export async function writeSteamConfig(configPath: string, config: SteamConfig): Promise<void> {
  // Create backup before writing
  try {
    await fs.copyFile(configPath, `${configPath}.backup`)
  } catch {
    // Ignore backup errors
  }
  await fs.writeFile(configPath, JSON.stringify(config, null, 2))
}

/**
 * Puts `entry` in the Steam config at `configPath`, for `linux-wallpaperengine
 * --playlist` to read: it replaces the items and settings of the playlist with
 * that name, keeping any other field Wallpaper Engine saved there, or adds it.
 * Every other playlist stays as it was. Leaves the file alone when nothing
 * changes; otherwise copies it to `config.json.backup` first.
 */
export async function writeSteamPlaylist(configPath: string, entry: SteamPlaylist): Promise<void> {
  const config = await readSteamConfig(configPath)
  // Wallpaper Engine's file may hold entries that are not playlists; they stay as they are
  const playlists: unknown[] = (config.steamuser.general.playlists ??= [])
  const index = playlists.findIndex(
    (playlist) =>
      Predicate.isObject(playlist) && 'name' in playlist && playlist.name === entry.name,
  )
  const found = playlists[index]
  const before = Predicate.isObject(found) ? found : undefined
  const settings =
    before && 'settings' in before && Predicate.isObject(before.settings) ? before.settings : {}
  const after = before
    ? { ...before, items: entry.items, settings: { ...settings, ...entry.settings } }
    : entry
  if (before && JSON.stringify(before) === JSON.stringify(after)) return
  if (before) playlists[index] = after
  else playlists.push(after)
  await writeSteamConfig(configPath, config)
}

type RandomIndex = (maxExclusive: number) => number

/** Unbiased Fisher–Yates. Every item has an equal chance of ending up first. */
function shuffle<T>(items: readonly T[], getRandomIndex: RandomIndex): T[] {
  const shuffled = [...items]
  for (let currentIndex = shuffled.length - 1; currentIndex > 0; currentIndex--) {
    const selectedIndex = getRandomIndex(currentIndex + 1)
    const selectedItem = shuffled[selectedIndex]
    shuffled[selectedIndex] = shuffled[currentIndex]
    shuffled[currentIndex] = selectedItem
  }
  return shuffled
}

/**
 * EXPERIMENTAL — workaround for an upstream linux-wallpaperengine bug.
 *
 * Why this exists: when a playlist is launched with `--playlist`, the backend
 * shuffles internally but then seeks back to `playlist.items.front()` on
 * startup, so a "random" playlist always opens on the same (first) wallpaper.
 * See jagrat7/linux-wallpaper-engine#81 and upstream Almamu/linux-wallpaperengine.
 *
 * How it works around it: for random playlists we pre-shuffle the saved item
 * order before the runner writes it into config.json, so whatever the backend
 * forces as `items[0]` is itself random. Returns the input unchanged for
 * non-random or single-item playlists. Pure — does not mutate `items`.
 *
 * CAUTION: this reorders the playlist's saved items, not just the start
 * index. It is a stopgap, not the intended design — remove it (and its single
 * call site in playlist.ts) with `--playlist`, when native playlists land.
 */
export function experimentalRandomizeStartItem<T>(
  items: T[],
  order: PlaylistOrder,
  getRandomIndex: RandomIndex = randomInt,
): T[] {
  if (order !== 'random') return items
  if (items.length <= 1) return items
  return shuffle(items, getRandomIndex)
}

/**
 * The answer to a playlist write that threw: a refusal's own words, or else the
 * error's message or `fallback`, logged with `fallback` as its label.
 */
export function writeFailure(error: unknown, fallback: string): MutationResult {
  if (error instanceof PlaylistRejected) return { success: false, error: error.message }
  console.error(`${fallback}:`, error)
  return { success: false, error: error instanceof Error ? error.message : fallback }
}

/** `write`, answering with its failure as the result the UI shows. */
export const answer = <A extends MutationResult>(
  write: Effect.Effect<A, unknown>,
  fallback: string,
): Effect.Effect<A | MutationResult> =>
  Effect.catch(write, (error) => Effect.sync(() => writeFailure(error, fallback)))

/** `resolveWallpaperEngineAssetsDir` as an Effect. */
export const findAssetsDir = (basePaths?: string[]): Effect.Effect<string | null> =>
  Effect.promise(() => resolveWallpaperEngineAssetsDir(basePaths))
