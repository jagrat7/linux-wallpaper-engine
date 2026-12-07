import { Effect } from 'effect'
import type { ApplyResult } from '@wallpaperx/contracts/wallpaper'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { PlaylistService } from '../../services/playlists/playlist'
import { ProviderService } from '../../services/providers/provider'
import { SupervisorService } from '../../services/supervisor/supervisor'
import { showOutcome } from '../../utils/supervisor'

export const PlaylistHandlers = PlaylistRpcs.toLayer(
  Effect.gen(function* () {
    const playlists = yield* PlaylistService
    const provider = yield* ProviderService
    const supervisor = yield* SupervisorService
    const run = Effect.runPromise

    // The wallpaper a playlist of `items` starts on: its first one on disk, which is
    // where its runner starts, or its first item when none is. When the library
    // has none of them on disk, as on the first launch after the playlist import,
    // which saved its items before any scan, the library is scanned first
    async function playlistLead(items: readonly WallpaperKey[]): Promise<WallpaperKey> {
      const firstOnDisk = async () =>
        (await run(provider.findWallpapers(items))).find(
          ({ onDisk, folder }) => onDisk && folder !== null,
        )?.id
      try {
        return (
          (await firstOnDisk()) ??
          (await run(provider.readLibrary({ settled: true })).then(firstOnDisk)) ??
          items[0]
        )
      } catch (error) {
        console.error('Finding where a playlist starts failed:', error)
        return items[0]
      }
    }

    // Start playlist `id` on `screens`, or on every connected screen, replacing
    // whatever they showed. A playlist the user starts plays, even on a screen that
    // was paused. The screens name it by id, so a rename leaves them playing it
    async function startPlaylist(
      id: string,
      screens: string[] | undefined,
      stampLastApplied: boolean,
    ): Promise<ApplyResult> {
      const playlist = await run(playlists.getPlaylist({ id }))
      if (!playlist) return { success: false, error: 'Playlist not found' }
      if (playlist.items.length === 0)
        return { success: false, error: 'Playlist has no wallpapers' }

      const result = await run(
        supervisor.dispatch({
          kind: 'show',
          // Inside the queue, just before the start: stamping shuffles a random
          // playlist's saved order, which the runner writes for the backend then
          placements: async () => {
            if (stampLastApplied) await run(playlists.stampLastApplied(id))
            // Read again: the stamp may have reordered it
            const { items } = (await run(playlists.getPlaylist({ id }))) ?? playlist
            const wallpaperId = await playlistLead(items.length > 0 ? items : playlist.items)
            return [
              {
                screens,
                item: { kind: 'wallpaper-engine', wallpaperId, playlistId: playlist.id },
                paused: false,
              },
            ]
          },
        }),
      )
      return showOutcome(result)
    }

    // The playlist running on each screen that runs one, by id. A playlist that was
    // deleted is left out, even when a new one took its name
    async function activePlaylists(): Promise<{ id: string; name: string; screen: string }[]> {
      const active = [...supervisor.screens()].flatMap(([screen, { item, live }]) =>
        live && item.playlistId ? [{ screen, playlistId: item.playlistId }] : [],
      )
      const ids = [...new Set(active.map(({ playlistId }) => playlistId))]
      const names = new Map(
        (await Promise.all(ids.map((id) => run(playlists.getPlaylist({ id }))))).flatMap(
          (playlist) => (playlist ? [[playlist.id, playlist.name] as const] : []),
        ),
      )
      return active.flatMap(({ screen, playlistId }) => {
        const name = names.get(playlistId)
        return name ? [{ id: playlistId, name, screen }] : []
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

        await run(supervisor.dispatch({ kind: 'stop', screens: playlistScreens }))

        if (remainingScreens.length > 0) {
          const result = await startPlaylist(playlistId, remainingScreens, false)
          if (!result.success) return result
        }
      }

      return { success: true }
    }

    // On one screen, or on every connected screen; in window mode, in the one window
    function startOnScreens(playlistId: string, screen?: string): Promise<ApplyResult> {
      return startPlaylist(playlistId, screen ? [screen] : undefined, true)
    }

    return {
      'playlist.list': () => playlists.getPlaylists,
      'playlist.get': ({ id }) => playlists.getPlaylist({ id }),
      'playlist.create': (playlist) => playlists.createPlaylist(playlist),
      'playlist.update': ({ id, playlist }) => playlists.updatePlaylist(id, playlist),
      'playlist.delete': ({ id }) => playlists.deletePlaylist(id),
      'playlist.stop': (input) => Effect.promise(() => stopPlaylists(input)),
      'playlist.start': ({ playlistId, screen }) =>
        Effect.promise(() => startOnScreens(playlistId, screen)),
      'playlist.active': () => Effect.promise(activePlaylists),
    }
  }),
)
