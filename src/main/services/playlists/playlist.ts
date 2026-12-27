import { randomUUID } from 'node:crypto'
import { Cache, Clock, Context, Effect, Exit, Layer } from 'effect'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import type { Playlist, PlaylistDraft, PlaylistRef } from '@wallpaperx/contracts/playlist'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { DatabaseService } from '../database/database'
import { SettingsService } from '../settings'
import { startPlaylistProcess, type LaunchHostProgramFn } from './playlist-runner'
import {
  experimentalRandomizeStartItem,
  findAssetsDir,
  readSteamLibraries,
  steamRoots,
} from './playlist.utils'
import {
  PlaylistRejected,
  allPlaylists,
  deletePlaylist,
  findPlaylist,
  savePlaylist,
  stampStarted,
} from './playlist.sql'

/**
 * The user's playlists, saved in the `playlists` and `playlist_items` tables by
 * id, their items by wallpaper id (docs/adr/0005-sqlite-through-effect-sql.md).
 * Until native playlists, `linux-wallpaperengine --playlist` plays them: the
 * runner writes the one playlist into Steam's `config.json` just before it
 * starts the host program. When the database cannot be opened, reads find no
 * playlists and writes fail; each failure is logged.
 */
export class PlaylistService extends Context.Service<
  PlaylistService,
  {
    /**
     * Start a host program playing playlist `id` on `screens`. It writes the
     * playlist's installed wallpapers into Steam's config first, as the host program
     * reads it from there. Answers why it could not, in words the UI shows.
     */
    startProcess(
      id: string,
      screens: string[],
      launch: LaunchHostProgramFn,
    ): Effect.Effect<{ success: boolean; error?: string }>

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
     * Replaces playlist `id`'s name, settings and items: rename, reorder, add and
     * remove alike. Fails as `createPlaylist` does, and with `PlaylistRejected`
     * when there is no playlist `id`.
     */
    updatePlaylist(
      id: string,
      playlist: PlaylistDraft,
    ): Effect.Effect<MutationResult, PlaylistRejected | Error>

    /**
     * Deletes playlist `id`. A screen playing it keeps playing until it stops.
     * Fails with `PlaylistRejected` when there is no playlist `id`.
     */
    deletePlaylist(id: string): Effect.Effect<MutationResult, PlaylistRejected | Error>

    /**
     * Records that playlist `id` started now, and shuffles a random one's saved
     * order first, so the host program that reads it next starts on a random item (see
     * `experimentalRandomizeStartItem`). Best effort: a failure is logged.
     */
    stampLastApplied(id: string): Effect.Effect<void>
  }
>()('wallpaperx/PlaylistService') {
  static readonly layer = Layer.effect(
    PlaylistService,
    Effect.gen(function* () {
      const database = yield* DatabaseService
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

      const getPlaylist = (ref: PlaylistRef) =>
        database
          .run(findPlaylist(ref))
          .pipe(
            Effect.catch((error) =>
              Effect.as(Effect.logError('Reading a playlist failed:', error), null),
            ),
          )

      return PlaylistService.of({
        startProcess: (id, screens, launch) =>
          startPlaylistProcess(
            {
              database,
              settings,
              getPlaylist,
              steamLibraries: resolveSteamLibraryPaths(),
              assetsDir: resolveWallpaperEngineAssetsDir(),
            },
            id,
            screens,
            launch,
          ),

        resolveSteamLibraryPaths,

        resolveWallpaperEngineAssetsDir,

        getPlaylists: database
          .run(allPlaylists)
          .pipe(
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
            yield* database.run(
              stampStarted(id, now, (items, playlistSettings) =>
                experimentalRandomizeStartItem(items, playlistSettings.order),
              ),
            )
          }).pipe(
            Effect.catch((error) =>
              Effect.logError('Recording when a playlist started failed:', error),
            ),
          ),
      })
    }),
  )
}
