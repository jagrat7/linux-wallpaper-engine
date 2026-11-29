import type { playlistService } from './playlist'
import { settingsService } from '../settings'
import { databaseService } from '../database/database'
import { hostCommandExists } from '../../utils/host'
import type { WallpaperKey } from '../../../shared/contracts/provider'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  applyOverridesToSettings,
  type ApplyWallpaperOptions,
} from '../../../shared/contracts/wallpaper'
import { ensureSteamConfigPath, writeSteamPlaylist } from './playlist.utils'
import { playableFolders } from './playlist.sql'

// Starts the backend and records it against `screens`, as playing from wallpaper
// `lead`. Injected by the renderer, which owns every backend, to avoid a circular import
export type LaunchBackendFn = (
  screens: string[],
  args: string[],
  options: ApplyWallpaperOptions,
  lead: WallpaperKey,
) => Promise<unknown>

type PlaylistProcessService = Pick<
  typeof playlistService,
  'getPlaylist' | 'resolveWallpaperEngineAssetsDir'
>

/**
 * Starts `linux-wallpaperengine --playlist` for playlist `id`. The database
 * holds the playlist, but the backend reads it from Steam's `config.json`, so
 * the playlist's installed wallpapers are written there under its name, in
 * their saved order, just before launch.
 * Goes when native playlists replace `--playlist` (JAG-74).
 */
export async function startPlaylistProcess(
  service: PlaylistProcessService,
  id: string,
  screens: string[],
  launch: LaunchBackendFn,
): Promise<{ success: boolean; error?: string }> {
  const playlist = await service.getPlaylist({ id })
  if (!playlist) {
    return { success: false, error: 'Playlist not found' }
  }

  if (playlist.items.length === 0) {
    return { success: false, error: 'Playlist has no wallpapers' }
  }

  if (!(await hostCommandExists('linux-wallpaperengine'))) {
    return { success: false, error: BACKEND_NOT_INSTALLED_ERROR_MESSAGE }
  }

  try {
    const playable = await databaseService.run(playableFolders(playlist.id))
    const folders = playable.map((wallpaper) => wallpaper.path)
    if (playable.length === 0) {
      return { success: false, error: 'None of the playlist’s wallpapers are installed' }
    }

    const { delay, timeunit, mode, order, updateonpause, videosequence } = playlist.settings
    await writeSteamPlaylist(await ensureSteamConfigPath(), {
      name: playlist.name,
      items: folders,
      settings: { delay, timeunit, mode, order, updateonpause, videosequence },
    })

    const settings = await settingsService.loadSettings()
    const screenKeys = settings.windowMode ? ['default'] : screens
    const settingsArgs = settingsService.settingsToArgs(
      applyOverridesToSettings(settings, playlist.settings.overrides),
    )
    const assetsDir = settings.assetsDir ?? (await service.resolveWallpaperEngineAssetsDir())
    const args: string[] = []
    if (!settings.windowMode) {
      for (const screen of screenKeys) {
        args.push('--screen-root', screen)
      }
    }
    args.push('--playlist', playlist.name)
    args.push(...settingsArgs)
    if (!settings.assetsDir && assetsDir) {
      args.push('--assets-dir', assetsDir)
    }

    await launch(
      screenKeys,
      args,
      {
        backgroundId: playable[0].path,
        screen: settings.windowMode ? undefined : screens.length === 1 ? screens[0] : undefined,
      },
      playable[0].id,
    )

    return { success: true }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to apply playlist',
    }
  }
}
