import { randomUUID } from 'node:crypto'
import { Context, Effect, Layer } from 'effect'
import type { Playlist, PlaylistDraft, PlaylistRef } from '@wallpaperx/contracts/playlist'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { fromPromise } from '../../utils/effect'
import { DatabaseService } from '../database/database'
import { SettingsService } from '../settings'
import { startPlaylistProcess, type LaunchBackendFn } from './playlist-runner'
import {
  experimentalRandomizeStartItem,
  resolveSteamLibraryPaths,
  answer,
  findAssetsDir,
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
 * starts the backend. When the database cannot be opened, reads find no
 * playlists and writes fail; each failure is logged.
 */
export class PlaylistService extends Context.Service<
  PlaylistService,
  {
    /**
     * Start a backend playing playlist `id` on `screens`. It writes the
     * playlist's installed wallpapers into Steam's config first, as the backend
     * reads it from there.
     */
    startProcess(
      id: string,
      screens: string[],
      launch: LaunchBackendFn,
    ): Effect.Effect<{ success: boolean; error?: string }>

    /**
     * Every Steam library under `basePaths`, or by default under Steam's usual roots
     * and Snap installs: each root, and the libraries its `libraryfolders.vdf` lists.
     */
    resolveSteamLibraryPaths(basePaths?: readonly string[]): Effect.Effect<string[], Error>

    /** Wallpaper Engine's `assets` folder in the first Steam library that has one; null when none does. */
    resolveWallpaperEngineAssetsDir(basePaths?: string[]): Effect.Effect<string | null>

    /** Every playlist. None when the database cannot be read. */
    readonly getPlaylists: Effect.Effect<Playlist[]>

    /** The playlist `ref` names; null when there is none. */
    getPlaylist(ref: PlaylistRef): Effect.Effect<Playlist | null>

    /** Adds `playlist` with a new id, which the result carries. */
    createPlaylist(playlist: PlaylistDraft): Effect.Effect<MutationResult & { id?: string }>

    /** Replaces playlist `id`'s name, settings and items: rename, reorder, add and remove alike. */
    updatePlaylist(id: string, playlist: PlaylistDraft): Effect.Effect<MutationResult>

    /** Deletes playlist `id`. A screen playing it keeps playing until it stops. */
    deletePlaylist(id: string): Effect.Effect<MutationResult>

    /**
     * Records that playlist `id` started now, and shuffles a random one's saved
     * order first, so the backend that reads it next starts on a random item (see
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

      const getPlaylist = (ref: PlaylistRef) =>
        database.run(findPlaylist(ref)).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              console.error('Reading a playlist failed:', error)
              return null
            }),
          ),
        )

      return PlaylistService.of({
        startProcess: (id, screens, launch) =>
          startPlaylistProcess(
            { database, settings, getPlaylist, resolveWallpaperEngineAssetsDir: findAssetsDir },
            id,
            screens,
            launch,
          ),

        resolveSteamLibraryPaths: (basePaths) =>
          fromPromise(() => resolveSteamLibraryPaths(basePaths)),

        resolveWallpaperEngineAssetsDir: findAssetsDir,

        getPlaylists: database.run(allPlaylists).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              console.error('Reading the playlists failed:', error)
              return []
            }),
          ),
        ),

        getPlaylist,

        createPlaylist: (playlist) => {
          const id = randomUUID()
          return answer(
            Effect.as(database.run(savePlaylist(id, playlist, Date.now(), true)), {
              success: true,
              id,
            }),
            'Failed to create playlist',
          )
        },

        updatePlaylist: (id, playlist) =>
          answer(
            Effect.as(database.run(savePlaylist(id, playlist, Date.now(), false)), {
              success: true,
            }),
            'Failed to update playlist',
          ),

        deletePlaylist: (id) =>
          answer(
            Effect.as(
              database.run(
                Effect.flatMap(deletePlaylist(id), (found) =>
                  found
                    ? Effect.void
                    : Effect.fail(new PlaylistRejected({ message: 'Playlist not found' })),
                ),
              ),
              { success: true },
            ),
            'Failed to delete playlist',
          ),

        stampLastApplied: (id) =>
          database
            .run(
              stampStarted(id, Date.now(), (items, playlistSettings) =>
                experimentalRandomizeStartItem(items, playlistSettings.order),
              ),
            )
            .pipe(
              Effect.catch((error) =>
                Effect.sync(() =>
                  console.error('Recording when a playlist started failed:', error),
                ),
              ),
            ),
      })
    }),
  )
}
