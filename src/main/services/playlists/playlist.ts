import { randomUUID } from 'node:crypto'
import { Cache, Clock, Context, Effect, Exit, Layer, Option } from 'effect'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import { type Playlist, type PlaylistDraft, type PlaylistRef } from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { followsTheme } from '@wallpaperx/playlist'
import { fileExists } from '../../utils/host'
import { DatabaseService } from '../database/database'
import { SettingsService } from '../settings'
import { SystemThemeService } from '../system-theme/system-theme'
import {
  findAssetsDir,
  readSteamLibraries,
  resolveItems,
  steamRoots,
  turnOf,
} from './playlist.utils'
import {
  PlaylistRejected,
  allPlaylists,
  deletePlaylist,
  findPlaylist,
  savePlaylist,
  stampStarted,
  themeWallpapers,
  pathsOnDisk,
  type SavedPlaylist,
} from './playlist.sql'

/**
 * The user's playlists, saved in the `playlists` and `playlist_items` tables by
 * id, their items as wallpapers or rules (docs/adr/0016-every-playlist-is-smart.md).
 * Each read works out what the items stand for with the desktop's theme and the
 * library as they are then, and by day or by night, which is what the rotation service plays. When the
 * database cannot be opened, reads
 * find no playlists and writes fail; each failure is logged.
 */
export class PlaylistService extends Context.Service<
  PlaylistService,
  {
    /**
     * Every Steam library under `basePaths`, or by default under Steam's usual roots
     * and Snap installs: each root, and the libraries its `libraryfolders.vdf` lists.
     * Remembered for `CACHE_TTL`, and shared with the callers that ask meanwhile.
     */
    resolveSteamLibraryPaths(basePaths?: readonly string[]): Effect.Effect<string[], Error>

    /** Wallpaper Engine's `assets` folder in the first Steam library that has one; null when none does. */
    resolveWallpaperEngineAssetsDir(basePaths?: string[]): Effect.Effect<string | null>

    /** Every playlist. None when the database cannot be read. */
    readonly getPlaylists: Effect.Effect<Playlist[]>

    /** The playlist `ref` names; null when there is none. */
    getPlaylist(ref: PlaylistRef): Effect.Effect<Playlist | null>

    /**
     * Adds `playlist` with a new id, which the result carries. Fails with
     * `PlaylistRejected` for a name another playlist has, or an item the library
     * has no row for, and with the database's error when it cannot save.
     */
    createPlaylist(
      playlist: PlaylistDraft,
    ): Effect.Effect<MutationResult & { id?: string }, PlaylistRejected | Error>

    /**
     * Replaces playlist `id`'s name, settings, trigger and items: rename, reorder, add and
     * remove alike. Fails as `createPlaylist` does, and with `PlaylistRejected`
     * when there is no playlist `id`.
     */
    updatePlaylist(
      id: string,
      playlist: PlaylistDraft,
    ): Effect.Effect<MutationResult, PlaylistRejected | Error>

    /**
     * Deletes playlist `id` and its saved rotations.
     * Fails with `PlaylistRejected` when there is no playlist `id`.
     */
    deletePlaylist(id: string): Effect.Effect<MutationResult, PlaylistRejected | Error>

    /** Records that playlist `id` started now. Best effort: a failure is logged. */
    stampLastApplied(id: string): Effect.Effect<void>
  }
>()('wallpaperx/PlaylistService') {
  static readonly layer = Layer.effect(
    PlaylistService,
    Effect.gen(function* () {
      const database = yield* DatabaseService
      const systemTheme = yield* SystemThemeService
      const settings = yield* SettingsService

      // The libraries under each set of roots, by the roots joined with NUL,
      // which no path holds. A lookup that fails is not remembered
      const libraries = yield* Cache.makeWith(
        (roots: string) => readSteamLibraries(roots === '' ? [] : roots.split('\0')),
        {
          capacity: 8,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? CACHE_TTL : 0),
        },
      )
      const resolveSteamLibraryPaths = (basePaths?: readonly string[]) =>
        Effect.flatMap(steamRoots(basePaths), (roots) => Cache.get(libraries, roots.join('\0')))
      // Not in a remembered library, it may be in one Steam added since, so the lists are read again
      const resolveWallpaperEngineAssetsDir = (basePaths?: string[]) =>
        Effect.gen(function* () {
          const key = (yield* steamRoots(basePaths)).join('\0')
          return (
            (yield* findAssetsDir(yield* Cache.get(libraries, key))) ??
            (yield* findAssetsDir(yield* Cache.refresh(libraries, key)))
          )
        }).pipe(Effect.orDie)

      /** Whether any of `ids` can be shown: its files are there. */
      const anyOnDisk = (ids: readonly WallpaperKey[]) =>
        Effect.gen(function* () {
          const paths = yield* database.run(pathsOnDisk([...new Set(ids)]))
          return Option.isSome(yield* Effect.findFirst(paths, fileExists))
        })

      /**
       * `saved` with what their items stand for now, and whose turn it is. Asks for the theme only
       * when one of them follows it.
       */
      const resolved = (saved: readonly SavedPlaylist[]) =>
        Effect.gen(function* () {
          const follows = saved.some(followsTheme)
          const theme = follows
            ? yield* systemTheme.getTheme()
            : { scheme: 'dark' as const, name: null }
          const found = follows ? yield* database.run(themeWallpapers) : []
          return yield* Effect.forEach(saved, (playlist) =>
            Effect.gen(function* () {
              const { items, dayNight } = playlist
              const day = resolveItems(items, theme, found)
              if (!dayNight) {
                return { ...playlist, wallpapers: day, half: 'day', resting: [] } satisfies Playlist
              }
              const lists = { day, night: resolveItems(dayNight.items, theme, found) }
              const turn = yield* turnOf(dayNight, theme.scheme, settings.getSetting('city'))
              const other = turn === 'day' ? 'night' : 'day'
              // With nothing of its own to show, a list leaves its turn to the other
              const passes = !(yield* anyOnDisk(lists[turn])) && (yield* anyOnDisk(lists[other]))
              const [half, rests] = passes ? ([other, turn] as const) : ([turn, other] as const)
              return { ...playlist, wallpapers: lists[half], half, resting: lists[rests] }
            }),
          )
        })

      const getPlaylist = (ref: PlaylistRef) =>
        database.run(findPlaylist(ref)).pipe(
          Effect.flatMap((saved) => resolved(saved ? [saved] : [])),
          Effect.map(([playlist]) => playlist ?? null),
          Effect.catch((error) =>
            Effect.as(Effect.logError('Reading a playlist failed:', error), null),
          ),
        )

      return PlaylistService.of({
        resolveSteamLibraryPaths,

        resolveWallpaperEngineAssetsDir,

        getPlaylists: database.run(allPlaylists).pipe(
          Effect.flatMap(resolved),
          Effect.catch((error) =>
            Effect.as(Effect.logError('Reading the playlists failed:', error), []),
          ),
        ),

        getPlaylist,

        createPlaylist: (playlist) =>
          Effect.gen(function* () {
            const id = randomUUID()
            const now = yield* Clock.currentTimeMillis
            yield* database.run(savePlaylist(id, playlist, now, true))
            return { success: true, id }
          }),

        updatePlaylist: (id, playlist) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            yield* database.run(savePlaylist(id, playlist, now, false))
            return { success: true }
          }),

        deletePlaylist: (id) =>
          Effect.gen(function* () {
            if (!(yield* database.run(deletePlaylist(id)))) {
              return yield* new PlaylistRejected({ message: 'Playlist not found' })
            }
            return { success: true }
          }),

        stampLastApplied: (id) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            yield* database.run(stampStarted(id, now))
          }).pipe(
            Effect.catch((error) =>
              Effect.logError('Recording when a playlist started failed:', error),
            ),
          ),
      })
    }),
  )
}
