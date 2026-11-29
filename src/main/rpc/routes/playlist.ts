import { Effect } from 'effect'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'
import { playlistService } from '../../services/playlists/playlist'
import { settingsService } from '../../services/settings'
import { displayService } from '../../services/display'
import { type ApplyResult, wallpaperService } from '../../services/wallpaper/wallpaper'

function startPlaylist(name: string, screens: string[], stampLastApplied: boolean) {
  return wallpaperService.apply({ kind: 'playlist', name, screens, stampLastApplied })
}

// The playlist running on each screen that runs one
async function activePlaylists(): Promise<{ name: string; screen: string }[]> {
  return (await wallpaperService.getActive()).flatMap(({ screen, playlist }) =>
    playlist ? [{ name: playlist, screen }] : [],
  )
}

// Stop the playlist on the matching screens; the rest of each playlist keeps running
async function stopPlaylists(input: {
  screen?: string
  playlistName?: string
}): Promise<ApplyResult> {
  const active = await activePlaylists()
  const targetScreens = active
    .filter(
      (entry) =>
        (!input.screen || entry.screen === input.screen) &&
        (!input.playlistName || entry.name === input.playlistName),
    )
    .map((entry) => entry.screen)
  if (targetScreens.length === 0) return { success: true }

  const targetScreenSet = new Set(targetScreens)
  const affectedPlaylistNames = new Set(
    active.filter((entry) => targetScreenSet.has(entry.screen)).map((entry) => entry.name),
  )

  for (const playlistName of affectedPlaylistNames) {
    const playlistScreens = active
      .filter((entry) => entry.name === playlistName)
      .map((entry) => entry.screen)
    const remainingScreens = playlistScreens.filter((screen) => !targetScreenSet.has(screen))

    await wallpaperService.stop(playlistScreens)

    if (remainingScreens.length > 0) {
      const result = await startPlaylist(playlistName, remainingScreens, false)
      if (!result.success) return result
    }
  }

  return { success: true }
}

async function startOnScreens(playlistName: string, screen?: string): Promise<ApplyResult> {
  const settings = await settingsService.loadSettings()
  const targetScreens = screen
    ? [screen]
    : settings.windowMode
      ? ['default']
      : (await displayService.detectDisplays()).map((d) => d.name)

  await wallpaperService.stop(targetScreens)

  return startPlaylist(playlistName, targetScreens, true)
}

export const PlaylistHandlers = PlaylistRpcs.toLayer({
  'playlist.list': () => Effect.promise(() => playlistService.getPlaylists()),
  'playlist.get': ({ name }) => Effect.promise(() => playlistService.getPlaylist(name)),
  'playlist.create': (playlist) => Effect.promise(() => playlistService.createPlaylist(playlist)),
  'playlist.update': ({ name, playlist }) =>
    Effect.promise(() => playlistService.updatePlaylist(name, playlist)),
  'playlist.delete': ({ name }) => Effect.promise(() => playlistService.deletePlaylist(name)),
  'playlist.stop': (input) => Effect.promise(() => stopPlaylists(input)),
  'playlist.start': ({ playlistName, screen }) =>
    Effect.promise(() => startOnScreens(playlistName, screen)),
  'playlist.active': () => Effect.promise(activePlaylists),
})
