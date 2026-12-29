import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { glob } from 'glob'
import { Clock, Effect } from 'effect'
import { STEAM_ROOT_PATHS } from '@wallpaperx/contracts/app'
import type { AppSettings } from '@wallpaperx/contracts/app'
import type { DayNight, PlaylistHalf, PlaylistItem } from '@wallpaperx/contracts/playlist'
import { matchesTheme } from '@wallpaperx/playlist'
import { halfAt } from '@wallpaperx/playlist/day-night'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { SystemTheme, ThemeScheme } from '@wallpaperx/contracts/theme'
import { isOfTheme } from '@wallpaperx/wallpaper-key'
import { toError } from '../../utils/effect'
import { fileExists } from '../../utils/host'
import { sunPlace } from '../../utils/timezone'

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

// ── What a playlist's items stand for now ──────────────────────────────────

/**
 * The wallpapers `items` stand for while the desktop shows `theme`, in play
 * order. `themeWallpapers` is what every theme comes with. A wallpaper the
 * playlist names itself plays where it is named, and as often; a rule gives the
 * rest, each once.
 */
export const resolveItems = (
  items: readonly PlaylistItem[],
  theme: Pick<SystemTheme, 'scheme' | 'name'>,
  themeWallpapers: readonly WallpaperKey[],
): WallpaperKey[] => {
  const playing = items.filter((item) => matchesTheme(item.when, theme))
  const given = new Set(playing.flatMap((item) => (item.kind === 'wallpaper' ? item.id : [])))
  return playing.flatMap((item) => {
    if (item.kind === 'wallpaper') return item.id
    const found = themeWallpapers.filter(
      (key) =>
        !given.has(key) &&
        isOfTheme({ provider: 'theme', id: key.slice('theme:'.length) }, theme.name),
    )
    for (const id of found) given.add(id)
    return found
  })
}

/** The list of a split playlist whose turn it is, by the desktop's theme or by the clock. */
export const turnOf = (
  dayNight: DayNight,
  scheme: ThemeScheme,
  city: AppSettings['city'],
): Effect.Effect<PlaylistHalf> =>
  dayNight.source === 'theme'
    ? Effect.succeed(scheme === 'dark' ? 'night' : 'day')
    : Effect.zipWith(sunPlace(dayNight, city), Clock.currentTimeMillis, (place, now) =>
        halfAt(dayNight, place, now),
      )
