import { Effect } from 'effect'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'
import type { ActivePlaylist } from '../../../shared/contracts/playlist'
import { playlistService } from '../../services/playlists/playlist'
import { displayService } from '../../services/display'
import { invalidationService } from '../../services/invalidation'
import { rotationService } from '../../services/rotation/rotation'
import { wallpaperService } from '../../services/wallpaper/wallpaper'

// The playlist rotating on each screen that runs one, by id, with the item it
// shows. A playlist that was deleted is left out, even when a new one took its name
async function activePlaylists(): Promise<ActivePlaylist[]> {
  const rotations = [...rotationService.rotations().values()]
  if (rotations.length === 0) return []
  const ids = [...new Set(rotations.map((rotation) => rotation.playlistId))]
  const [playlists, active] = await Promise.all([
    Promise.all(ids.map((id) => playlistService.getPlaylist({ id }))),
    wallpaperService.getActive(),
  ])
  const names = new Map(
    playlists.flatMap((playlist) => (playlist ? [[playlist.id, playlist.name] as const] : [])),
  )
  const titles = new Map(active.map(({ screen, title }) => [screen, title]))
  return rotations.flatMap((rotation) => {
    const name = names.get(rotation.playlistId)
    if (name === undefined) return []
    return [
      {
        id: rotation.playlistId,
        name,
        screen: rotation.screen,
        wallpaperId: rotation.wallpaperId,
        title: titles.get(rotation.screen) ?? null,
        paused: rotation.phase === 'paused',
        dueAt: rotation.dueAt,
        position: rotation.position,
        length: rotation.length,
      },
    ]
  })
}

// The screens playlist `playlistId` rotates on, or `screen` alone when it is one of them
const rotatingScreens = (input: { screen?: string; playlistId?: string }) =>
  [...rotationService.rotations().values()]
    .filter(
      (rotation) =>
        (!input.screen || rotation.screen === input.screen) &&
        (!input.playlistId || rotation.playlistId === input.playlistId),
    )
    .map((rotation) => rotation.screen)

async function startOnScreens(playlistId: string, screen?: string) {
  const screens = screen
    ? [screen]
    : (await displayService.detectDisplays()).map((display) => display.name)
  return wallpaperService.apply({
    kind: 'playlist',
    id: playlistId,
    screens,
    stampLastApplied: true,
  })
}

// After a save or a delete, the playlist's rotations take it up; screens they changed refresh at once.
// Uninterruptible, so a caller that goes away after the save still has the rotations reload it
const thenReload = (playlistId: string, save: () => Promise<{ success: boolean }>) =>
  Effect.gen(function* () {
    const result = yield* Effect.promise(save)
    if (!result.success) return result
    const { changed } = yield* rotationService.dispatch({ kind: 'reload', playlistId })
    if (changed.length > 0) invalidationService.emit('wallpaper.applied')
    return result
  }).pipe(Effect.uninterruptible)

export const PlaylistHandlers = PlaylistRpcs.toLayer({
  'playlist.list': () => Effect.promise(() => playlistService.getPlaylists()),
  'playlist.get': ({ id }) => Effect.promise(() => playlistService.getPlaylist({ id })),
  'playlist.create': (playlist) => Effect.promise(() => playlistService.createPlaylist(playlist)),
  'playlist.update': ({ id, playlist }) =>
    thenReload(id, () => playlistService.updatePlaylist(id, playlist)),
  'playlist.delete': ({ id }) => thenReload(id, () => playlistService.deletePlaylist(id)),
  'playlist.stop': (input) =>
    Effect.promise(async () => {
      const screens = rotatingScreens(input)
      if (screens.length === 0) return { success: true }
      // Exactly those screens: in window mode the window may run another playlist
      return wallpaperService.stop(screens, { exact: true })
    }),
  'playlist.start': ({ playlistId, screen }) =>
    Effect.promise(() => startOnScreens(playlistId, screen)),
  'playlist.step': ({ direction, screens }) =>
    Effect.map(rotationService.dispatch({ kind: direction, screens }), (result) => {
      if (result.changed.length > 0) invalidationService.emit('wallpaper.applied')
      const [failure] = result.failed
      return failure
        ? { success: false, error: failure.message ?? 'No playlist is playing there' }
        : { success: true }
    }),
  'playlist.active': () => Effect.promise(activePlaylists),
})
