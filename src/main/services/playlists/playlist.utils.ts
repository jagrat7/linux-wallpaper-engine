import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { randomInt } from 'node:crypto'
import { glob } from 'glob'
import { Effect, Option, Predicate, Schema } from 'effect'
import { STEAM_ROOT_PATHS } from '@wallpaperx/contracts/app'
import type { PlaylistOrder, SteamPlaylist } from '@wallpaperx/contracts/playlist'
import { toError } from '../../utils/effect'
import { decodeJson } from '../../utils/json'

// Steam installed as a Snap keeps its root in the Snap's home
const SNAP_STEAM_ROOTS = '.local/share/Steam'

// Inside a Steam library: Wallpaper Engine's folder, its assets and its config
const WALLPAPER_ENGINE = 'steamapps/common/wallpaper_engine'

const expandHome = (basePath: string) =>
  basePath.startsWith('~') ? path.join(process.env.HOME ?? '', basePath.slice(1)) : basePath

/** Whether something is at `target`. */
const exists = (target: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    fs.access(target).then(
      () => true,
      () => false,
    ),
  )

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
      const assetsDir = path.join(library, WALLPAPER_ENGINE, 'assets')
      if (yield* exists(assetsDir)) return assetsDir
    }
    return null
  })

/**
 * Wallpaper Engine's `config.json` in the first of `libraries` that has one, or
 * a new one with no playlists in the first library it can be made in.
 */
export const ensureSteamConfigPath = (libraries: readonly string[]): Effect.Effect<string, Error> =>
  Effect.gen(function* () {
    for (const library of libraries) {
      const configPath = path.join(library, WALLPAPER_ENGINE, 'config.json')
      if (yield* exists(configPath)) return configPath
    }
    for (const library of libraries) {
      const configDir = path.join(library, WALLPAPER_ENGINE)
      const configPath = path.join(configDir, 'config.json')
      const made = yield* Effect.promise(() =>
        fs
          .mkdir(configDir, { recursive: true })
          .then(() =>
            fs.writeFile(configPath, JSON.stringify({ steamuser: DEFAULT_STEAMUSER }, null, 2)),
          )
          .then(
            () => true,
            () => false,
          ),
      )
      if (made) return configPath
    }
    return yield* Effect.fail(new Error('Could not find or create Wallpaper Engine config.json'))
  })

// Wallpaper Engine's file: an object whose playlists, when it has some, are a
// list. Every field the app does not read is kept as it was
const JsonObject = Schema.Record(Schema.String, Schema.Unknown)
const SteamConfigJson = Schema.StructWithRest(
  Schema.Struct({
    steamuser: Schema.optionalKey(
      Schema.StructWithRest(
        Schema.Struct({
          general: Schema.optionalKey(
            Schema.StructWithRest(
              Schema.Struct({ playlists: Schema.optionalKey(Schema.Array(Schema.Unknown)) }),
              [JsonObject],
            ),
          ),
        }),
        [JsonObject],
      ),
    ),
  }),
  [JsonObject],
)

// What a config gets when it has no `steamuser`, as Wallpaper Engine starts one
const DEFAULT_STEAMUSER: NonNullable<(typeof SteamConfigJson.Type)['steamuser']> = {
  general: { playlists: [] },
  wallpaperconfig: { selectedwallpapers: {} },
}

// An object of the file as written, each key in its place; one that is not an object reads as none
const decodeObject = Schema.decodeUnknownOption(JsonObject)
const objectAt = (value: unknown) => Option.getOrUndefined(decodeObject(value))

/**
 * The Steam config at `configPath`, twice: `config` to read, and `file`, the same
 * object with every key where Wallpaper Engine wrote it, to write back. An empty
 * one when it is not there. Fails when it is not JSON shaped as Wallpaper Engine writes it.
 */
const readSteamConfig = (configPath: string) =>
  Effect.tryPromise({
    try: () => fs.readFile(configPath, 'utf-8'),
    catch: toError,
  }).pipe(
    Effect.catchIf(
      (error) => 'code' in error && error.code === 'ENOENT',
      () => Effect.succeed('{}'),
    ),
    Effect.flatMap((text) =>
      Effect.all({
        config: decodeJson(SteamConfigJson, configPath)(text),
        file: decodeJson(JsonObject, configPath)(text),
      }),
    ),
  )

/**
 * Puts `entry` in the Steam config at `configPath`, for `linux-wallpaperengine
 * --playlist` to read: it replaces the items and settings of the playlist with
 * that name, keeping any other field Wallpaper Engine saved there, or adds it.
 * Every other playlist, and every other field, stays as it was and where it was.
 * Leaves the file alone when nothing changes; otherwise copies it to
 * `config.json.backup` first.
 */
export const writeSteamPlaylist = (configPath: string, entry: SteamPlaylist) =>
  Effect.gen(function* () {
    const { config, file } = yield* readSteamConfig(configPath)
    // Wallpaper Engine's file may hold entries that are not playlists; they stay as they are
    const playlists = config.steamuser?.general?.playlists ?? []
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
    // Each object is rebuilt from the file's own, so a replaced key keeps its place
    const steamuser = objectAt(file.steamuser) ?? DEFAULT_STEAMUSER
    const written = {
      ...file,
      steamuser: {
        ...steamuser,
        general: {
          ...objectAt(steamuser.general),
          playlists: before ? playlists.with(index, after) : [...playlists, after],
        },
      },
    }
    yield* Effect.tryPromise({
      // A copy of the file as it was, kept beside it; one that cannot be made is not missed
      try: () =>
        fs
          .copyFile(configPath, `${configPath}.backup`)
          .catch(() => {})
          .then(() => fs.writeFile(configPath, JSON.stringify(written, null, 2))),
      catch: toError,
    })
  })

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
 * Why this exists: when a playlist is launched with `--playlist`, the host program
 * shuffles internally but then seeks back to `playlist.items.front()` on
 * startup, so a "random" playlist always opens on the same (first) wallpaper.
 * See jagrat7/linux-wallpaper-engine#81 and upstream Almamu/linux-wallpaperengine.
 *
 * How it works around it: for random playlists we pre-shuffle the saved item
 * order before the runner writes it into config.json, so whatever the host program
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
