import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { glob } from 'glob'
import { Effect } from 'effect'
import { STEAM_ROOT_PATHS } from '@wallpaperx/contracts/app'
import { toError } from '../../utils/effect'
import { fileExists } from '../../utils/host'

// Steam installed as a Snap keeps its root in the Snap's home
const SNAP_STEAM_ROOTS = '.local/share/Steam'

// Inside a Steam library: Wallpaper Engine's assets
const ASSETS = 'steamapps/common/wallpaper_engine/assets'

const expandHome = (basePath: string) =>
  basePath.startsWith('~') ? path.join(process.env.HOME ?? '', basePath.slice(1)) : basePath

/** The Steam roots to look in: `basePaths`, or Steam's usual roots and the roots of Snap installs. */
export const steamRoots = (basePaths?: readonly string[]): Effect.Effect<string[], Error> =>
  basePaths
    ? Effect.succeed(basePaths.map(expandHome))
    : Effect.tryPromise({
        try: () => glob(path.join(process.env.HOME ?? '', 'snap/steam/*', SNAP_STEAM_ROOTS)),
        catch: toError,
      }).pipe(
        Effect.map((snapRoots) => [...STEAM_ROOT_PATHS.map(expandHome), ...snapRoots.toSorted()]),
      )

/**
 * Every Steam library under `roots`: each root, and the libraries its
 * `libraryfolders.vdf` lists. A root that is not a Steam root adds only itself.
 */
export const readSteamLibraries = (roots: readonly string[]): Effect.Effect<string[]> =>
  Effect.gen(function* () {
    const libraries = new Set<string>()
    for (const root of roots) {
      libraries.add(root)
      const data = yield* Effect.promise(() =>
        fs.readFile(path.join(root, 'steamapps/libraryfolders.vdf'), 'utf-8').catch(() => ''),
      )
      for (const match of data.matchAll(/"path"\s+"([^"]+)"/g)) {
        libraries.add(match[1].replace(/\\\\/g, '\\'))
      }
    }
    return [...libraries]
  })

/** Wallpaper Engine's `assets` folder in the first of `libraries` that has one; null when none does. */
export const findAssetsDir = (libraries: readonly string[]): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    for (const library of libraries) {
      const assetsDir = path.join(library, ASSETS)
      if (yield* fileExists(assetsDir)) return assetsDir
    }
    return null
  })
