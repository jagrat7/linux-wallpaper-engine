import { Effect } from 'effect'
import type { Playlist, PlaylistRef } from '@wallpaperx/contracts/playlist'
import type { DatabaseService } from '../database/database'
import type { SettingsService } from '../settings'
import { fromPromise } from '../../utils/effect'
import { hostCommandExists } from '../../utils/host'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  applyOverridesToSettings,
  type ApplyWallpaperOptions,
} from '@wallpaperx/contracts/wallpaper'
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

/** What the runner reads: the database, the settings, and the playlist service's own reads. */
interface PlaylistRunnerDeps {
  database: DatabaseService['Service']
  settings: SettingsService['Service']
  getPlaylist(ref: PlaylistRef): Effect.Effect<Playlist | null>
  resolveWallpaperEngineAssetsDir(): Effect.Effect<string | null>
}

/**
 * Starts `linux-wallpaperengine --playlist` for playlist `id`. The database
 * holds the playlist, but the backend reads it from Steam's `config.json`, so
 * the playlist's installed wallpapers are written there under its name, in
 * their saved order, just before launch.
 * Goes when native playlists replace `--playlist` (JAG-74).
 */
export const startPlaylistProcess = (
  deps: PlaylistRunnerDeps,
  id: string,
  screens: string[],
  launch: LaunchBackendFn,
): Effect.Effect<{ success: boolean; error?: string }> =>
  Effect.gen(function* () {
    const playlist = yield* deps.getPlaylist({ id })
    if (!playlist) {
      return { success: false, error: 'Playlist not found' }
    }

    if (playlist.items.length === 0) {
      return { success: false, error: 'Playlist has no wallpapers' }
    }

    if (!(yield* Effect.promise(() => hostCommandExists('linux-wallpaperengine')))) {
      return { success: false, error: BACKEND_NOT_INSTALLED_ERROR_MESSAGE }
    }

    return yield* Effect.gen(function* () {
      const playable = yield* deps.database.run(playableFolders(playlist.id))
      const folders = playable.map((wallpaper) => wallpaper.path)
      if (playable.length === 0) {
        return { success: false, error: 'None of the playlist’s wallpapers are installed' }
      }

      const { delay, timeunit, mode, order, updateonpause, videosequence } = playlist.settings
      yield* fromPromise(async () =>
        writeSteamPlaylist(await ensureSteamConfigPath(), {
          name: playlist.name,
          items: folders,
          settings: { delay, timeunit, mode, order, updateonpause, videosequence },
        }),
      )

      const settings = yield* deps.settings.loadSettings
      const screenKeys = settings.windowMode ? ['default'] : screens
      const settingsArgs = deps.settings.settingsToArgs(
        applyOverridesToSettings(settings, playlist.settings.overrides),
      )
      const assetsDir = settings.assetsDir ?? (yield* deps.resolveWallpaperEngineAssetsDir())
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

      yield* fromPromise(() =>
        launch(
          screenKeys,
          args,
          {
            backgroundId: playable[0].path,
            screen: settings.windowMode ? undefined : screens.length === 1 ? screens[0] : undefined,
          },
          playable[0].id,
        ),
      )

      return { success: true }
    }).pipe(
      Effect.catch((error) =>
        Effect.succeed({
          success: false,
          error: error instanceof Error ? error.message : 'Failed to apply playlist',
        }),
      ),
    )
  })
