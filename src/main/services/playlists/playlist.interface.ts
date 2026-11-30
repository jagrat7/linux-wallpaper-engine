import type { Playlist, PlaylistDraft, PlaylistRef } from '@wallpaperx/contracts/playlist'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import type { LaunchBackendFn } from './playlist-runner'

export interface IPlaylistService {
  /**
   * Start a backend playing playlist `id` on `screens`. It writes the
   * playlist's installed wallpapers into Steam's config first, as the backend
   * reads it from there.
   */
  startProcess(
    id: string,
    screens: string[],
    launch: LaunchBackendFn,
  ): Promise<{ success: boolean; error?: string }>

  /**
   * Every Steam library under `basePaths`, or by default under Steam's usual roots
   * and Snap installs: each root, and the libraries its `libraryfolders.vdf` lists.
   */
  resolveSteamLibraryPaths(basePaths?: readonly string[]): Promise<string[]>

  /** Wallpaper Engine's `assets` folder in the first Steam library that has one; null when none does. */
  resolveWallpaperEngineAssetsDir(basePaths?: string[]): Promise<string | null>

  /** Every playlist. None when the database cannot be read. */
  getPlaylists(): Promise<Playlist[]>

  /** The playlist `ref` names; null when there is none. */
  getPlaylist(ref: PlaylistRef): Promise<Playlist | null>

  /** Adds `playlist` with a new id, which the result carries. */
  createPlaylist(playlist: PlaylistDraft): Promise<MutationResult & { id?: string }>

  /** Replaces playlist `id`'s name, settings and items: rename, reorder, add and remove alike. */
  updatePlaylist(id: string, playlist: PlaylistDraft): Promise<MutationResult>

  /** Deletes playlist `id`. A screen playing it keeps playing until it stops. */
  deletePlaylist(id: string): Promise<MutationResult>

  /**
   * Records that playlist `id` started now, and shuffles a random one's saved
   * order first, so the backend that reads it next starts on a random item (see
   * `experimentalRandomizeStartItem`). Best effort: a failure is logged.
   */
  stampLastApplied(id: string): Promise<void>
}
