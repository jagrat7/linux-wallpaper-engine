import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { Playlist, PlaylistDraft, PlaylistRef } from '@wallpaperx/contracts/playlist'
import { databaseService } from '../database/database'
import { resolveSteamLibraryPaths, resolveWallpaperEngineAssetsDir } from './playlist.utils'
import {
  PlaylistRejected,
  allPlaylists,
  deletePlaylist,
  findPlaylist,
  savePlaylist,
  stampStarted,
} from './playlist.sql'

type WriteResult = { success: boolean; error?: string }

/**
 * The user's playlists, saved in the `playlists` and `playlist_items` tables by
 * id, their items by wallpaper id (docs/adr/0005-sqlite-through-effect-sql.md).
 * The rotation service plays them (docs/adr/0006-playlist-rotation-on-effect-fibers.md);
 * nothing here writes Steam's `config.json`. When the database cannot be
 * opened, reads find no playlists and writes fail; each failure is logged.
 */
class PlaylistService {
  private static instance: PlaylistService | null = null

  static getInstance(): PlaylistService {
    if (!PlaylistService.instance) {
      PlaylistService.instance = new PlaylistService()
    }
    return PlaylistService.instance
  }

  resolveSteamLibraryPaths = resolveSteamLibraryPaths

  resolveWallpaperEngineAssetsDir = resolveWallpaperEngineAssetsDir

  /** Every playlist. None when the database cannot be read. */
  async getPlaylists(): Promise<Playlist[]> {
    try {
      return await databaseService.run(allPlaylists)
    } catch (error) {
      console.error('Reading the playlists failed:', error)
      return []
    }
  }

  /** The playlist `ref` names; null when there is none. */
  async getPlaylist(ref: PlaylistRef): Promise<Playlist | null> {
    try {
      return await databaseService.run(findPlaylist(ref))
    } catch (error) {
      console.error('Reading a playlist failed:', error)
      return null
    }
  }

  /** Adds `playlist` with a new id, which the result carries. */
  createPlaylist(playlist: PlaylistDraft): Promise<WriteResult & { id?: string }> {
    const id = randomUUID()
    return this.write(savePlaylist(id, playlist, Date.now(), true), 'Failed to create playlist', {
      id,
    })
  }

  /** Replaces playlist `id`'s name, settings and items: rename, reorder, add and remove alike. */
  updatePlaylist(id: string, playlist: PlaylistDraft): Promise<WriteResult> {
    return this.write(savePlaylist(id, playlist, Date.now(), false), 'Failed to update playlist')
  }

  /** Deletes playlist `id`. A screen playing it keeps playing until it stops. */
  deletePlaylist(id: string): Promise<WriteResult> {
    return this.write(
      Effect.flatMap(deletePlaylist(id), (found) =>
        found ? Effect.void : Effect.fail(new PlaylistRejected({ message: 'Playlist not found' })),
      ),
      'Failed to delete playlist',
    )
  }

  /** Records that playlist `id` started now, for the "recent" sort. Best effort: a failure is logged. */
  async stampLastApplied(id: string): Promise<void> {
    try {
      await databaseService.run(stampStarted(id, Date.now()))
    } catch (error) {
      console.error('Recording when a playlist started failed:', error)
    }
  }

  // Runs a write, answering with the refusal's words or a generic failure
  private async write<E>(
    program: Effect.Effect<unknown, E, SqlClient.SqlClient>,
    fallback: string,
    extra: { id?: string } = {},
  ): Promise<WriteResult & { id?: string }> {
    try {
      await databaseService.run(program)
      return { success: true, ...extra }
    } catch (error) {
      if (error instanceof PlaylistRejected) return { success: false, error: error.message }
      console.error(`${fallback}:`, error)
      return { success: false, error: error instanceof Error ? error.message : fallback }
    }
  }
}

export const playlistService = PlaylistService.getInstance()
