import { Effect } from 'effect'
import type { PlaylistDraft } from '../../../shared/contracts/playlist'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'
import { playlistService } from '../../services/playlists/playlist'
import { settingsService } from '../../services/settings'
import { displayService } from '../../services/display'
import { type ApplyResult, wallpaperService } from '../../services/wallpaper/wallpaper'

function startPlaylist(id: string, screens: string[], stampLastApplied: boolean) {
  return wallpaperService.apply({
    kind: 'playlist',
    id,
    screens,
    stampLastApplied,
  })
}

// The playlist running on each screen that runs one. Screens remember a playlist
// by name until screen state moves to the database; one no playlist has now is left out
async function activePlaylists(): Promise<{ id: string; name: string; screen: string }[]> {
  const active = await wallpaperService.getActive()
  const names = [...new Set(active.flatMap(({ playlist }) => (playlist ? [playlist] : [])))]
  const ids = new Map(
    (await Promise.all(names.map((name) => playlistService.getPlaylist({ name })))).flatMap(
      (playlist) => (playlist ? [[playlist.name, playlist.id] as const] : []),
    ),
  )
  return active.flatMap(({ screen, playlist }) => {
    const id = playlist ? ids.get(playlist) : undefined
    return playlist && id ? [{ id, name: playlist, screen }] : []
  })
}

// Stop the playlist on the matching screens; the rest of each playlist keeps running
async function stopPlaylists(input: {
  screen?: string
  playlistId?: string
}): Promise<ApplyResult> {
  const active = await activePlaylists()
  const targetScreens = active
    .filter(
      (entry) =>
        (!input.screen || entry.screen === input.screen) &&
        (!input.playlistId || entry.id === input.playlistId),
    )
    .map((entry) => entry.screen)
  if (targetScreens.length === 0) return { success: true }

  const targetScreenSet = new Set(targetScreens)
  const affectedPlaylistIds = new Set(
    active.filter((entry) => targetScreenSet.has(entry.screen)).map((entry) => entry.id),
  )

  for (const playlistId of affectedPlaylistIds) {
    const playlistScreens = active
      .filter((entry) => entry.id === playlistId)
      .map((entry) => entry.screen)
    const remainingScreens = playlistScreens.filter((screen) => !targetScreenSet.has(screen))

    await wallpaperService.stop(playlistScreens)

    if (remainingScreens.length > 0) {
      const result = await startPlaylist(playlistId, remainingScreens, false)
      if (!result.success) return result
    }
  }

  return { success: true }
}

// Screens remember a playlist by name, so one playing a renamed playlist starts it
// again, paused when it was
async function updatePlaylist(id: string, playlist: PlaylistDraft) {
  const before = await playlistService.getPlaylist({ id })
  const result = await playlistService.updatePlaylist(id, playlist)
  if (!result.success || !before || before.name === playlist.name) return result

  const playing = (await wallpaperService.getActive()).filter(
    (entry) => entry.playlist === before.name,
  )
  if (playing.length === 0) return result
  const screens = playing.map((entry) => entry.screen)
  await wallpaperService.stop(screens)
  const restarted = await wallpaperService.apply({
    kind: 'playlist',
    id,
    screens,
    stampLastApplied: false,
    paused: playing.every((entry) => entry.paused),
  })
  if (!restarted.success) {
    console.error(`Restarting renamed playlist ${playlist.name} failed:`, restarted.error)
  }
  return result
}

async function startOnScreens(playlistId: string, screen?: string): Promise<ApplyResult> {
  const settings = await settingsService.loadSettings()
  const targetScreens = screen
    ? [screen]
    : settings.windowMode
      ? ['default']
      : (await displayService.detectDisplays()).map((d) => d.name)

  await wallpaperService.stop(targetScreens)

  return startPlaylist(playlistId, targetScreens, true)
}

export const PlaylistHandlers = PlaylistRpcs.toLayer({
  'playlist.list': () => Effect.promise(() => playlistService.getPlaylists()),
  'playlist.get': ({ id }) => Effect.promise(() => playlistService.getPlaylist({ id })),
  'playlist.create': (playlist) => Effect.promise(() => playlistService.createPlaylist(playlist)),
  'playlist.update': ({ id, playlist }) => Effect.promise(() => updatePlaylist(id, playlist)),
  'playlist.delete': ({ id }) => Effect.promise(() => playlistService.deletePlaylist(id)),
  'playlist.stop': (input) => Effect.promise(() => stopPlaylists(input)),
  'playlist.start': ({ playlistId, screen }) =>
    Effect.promise(() => startOnScreens(playlistId, screen)),
  'playlist.active': () => Effect.promise(activePlaylists),
})
