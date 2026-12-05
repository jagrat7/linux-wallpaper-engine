import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import type { Playlist, PlaylistDraft, PlaylistRef } from '@wallpaperx/contracts/playlist'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { databaseService } from '../database/database'
import type { IPlaylistService } from './playlist.interface'
import { startPlaylistProcess, type LaunchBackendFn } from './playlist-runner'
import {
  experimentalRandomizeStartItem,
  resolveSteamLibraryPaths,
  resolveWallpaperEngineAssetsDir,
  writeFailure,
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
export const playlistService = {
  /**
   * Start a backend playing playlist `id` on `screens`. It writes the
   * playlist's installed wallpapers into Steam's config first, as the backend
   * reads it from there.
   */
  startProcess(
    id: string,
    screens: string[],
    launch: LaunchBackendFn,
  ): Promise<{ success: boolean; error?: string }> {
    // `this`, not `playlistService`, so a test's copy with its own getPlaylist is the one read
    return startPlaylistProcess(this, id, screens, launch)
  },

  resolveSteamLibraryPaths,

  resolveWallpaperEngineAssetsDir,

  /** Every playlist. None when the database cannot be read. */
  async getPlaylists(): Promise<Playlist[]> {
    try {
      return await databaseService.run(allPlaylists)
    } catch (error) {
      console.error('Reading the playlists failed:', error)
      return []
    }
  },

  /** The playlist `ref` names; null when there is none. */
  async getPlaylist(ref: PlaylistRef): Promise<Playlist | null> {
    try {
      return await databaseService.run(findPlaylist(ref))
    } catch (error) {
      console.error('Reading a playlist failed:', error)
      return null
    }
  },

  /** Adds `playlist` with a new id, which the result carries. */
  async createPlaylist(playlist: PlaylistDraft): Promise<MutationResult & { id?: string }> {
    const id = randomUUID()
    try {
      await databaseService.run(savePlaylist(id, playlist, Date.now(), true))
      return { success: true, id }
    } catch (error) {
      return writeFailure(error, 'Failed to create playlist')
    }
  },

  /** Replaces playlist `id`'s name, settings and items: rename, reorder, add and remove alike. */
  async updatePlaylist(id: string, playlist: PlaylistDraft): Promise<MutationResult> {
    try {
      await databaseService.run(savePlaylist(id, playlist, Date.now(), false))
      return { success: true }
    } catch (error) {
      return writeFailure(error, 'Failed to update playlist')
    }
  },

  /** Deletes playlist `id`. A screen playing it keeps playing until it stops. */
  async deletePlaylist(id: string): Promise<MutationResult> {
    try {
      await databaseService.run(
        Effect.flatMap(deletePlaylist(id), (found) =>
          found
            ? Effect.void
            : Effect.fail(new PlaylistRejected({ message: 'Playlist not found' })),
        ),
      )
      return { success: true }
    } catch (error) {
      return writeFailure(error, 'Failed to delete playlist')
    }
  },

  /**
   * Records that playlist `id` started now, and shuffles a random one's saved
   * order first, so the backend that reads it next starts on a random item (see
   * `experimentalRandomizeStartItem`). Best effort: a failure is logged.
   */
  async stampLastApplied(id: string): Promise<void> {
    try {
      await databaseService.run(
        stampStarted(id, Date.now(), (items, settings) =>
          experimentalRandomizeStartItem(items, settings.order),
        ),
      )
    } catch (error) {
      console.error('Recording when a playlist started failed:', error)
    }
  },
} satisfies IPlaylistService
