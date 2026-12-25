import { Effect, Predicate } from 'effect'
import type { ApplyResult, MutationResult } from '@wallpaperx/contracts/wallpaper'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { PlaylistService } from '../../services/playlists/playlist'
import { ProviderService } from '../../services/providers/provider'
import { SupervisorService } from '../../services/supervisor/supervisor'
import { showOutcome } from '../../utils/supervisor'

/**
 * A playlist write's failure as the result the editor shows: a refusal in its
 * own words, anything else logged under `fallback` and named by its message.
 */
const answer =
  (fallback: string) =>
  <A extends MutationResult, E extends Error>(write: Effect.Effect<A, E>) =>
    Effect.catch(write, (error): Effect.Effect<MutationResult> =>
      Predicate.isTagged(error, 'PlaylistRejected')
        ? Effect.succeed({ success: false, error: error.message })
        : Effect.as(Effect.logError(`${fallback}:`, error), {
            success: false,
            error: error.message || fallback,
          }),
    )

export const PlaylistHandlers = PlaylistRpcs.toLayer(
  Effect.gen(function* () {
    const playlists = yield* PlaylistService
    const provider = yield* ProviderService
    const supervisor = yield* SupervisorService

    // The wallpaper a playlist of `items` starts on: its first one on disk, which is
    // where its runner starts, or its first item when none is. When the library
    // has none of them on disk, as on the first launch after the playlist import,
    // which saved its items before any scan, the library is scanned first
    const playlistLead = (items: readonly WallpaperKey[]) => {
      const firstOnDisk = provider
        .findWallpapers(items)
        .pipe(
          Effect.map((found) => found.find(({ onDisk, folder }) => onDisk && folder !== null)?.id),
        )
      return Effect.gen(function* () {
        const lead = yield* firstOnDisk
        if (lead) return lead
        yield* provider.readLibrary({ settled: true })
        return (yield* firstOnDisk) ?? items[0]
      }).pipe(
        Effect.catch((error) =>
          Effect.as(Effect.logError('Finding where a playlist starts failed:', error), items[0]),
        ),
      )
    }

    // Start playlist `id` on `screens`, or on every connected screen, replacing
    // whatever they showed. A playlist the user starts plays, even on a screen that
    // was paused. The screens name it by id, so a rename leaves them playing it
    const startPlaylist = (id: string, screens: string[] | undefined, stampLastApplied: boolean) =>
      Effect.gen(function* () {
        const playlist = yield* playlists.getPlaylist({ id })
        if (!playlist) return { success: false, error: 'Playlist not found' }
        if (playlist.items.length === 0) {
          return { success: false, error: 'Playlist has no wallpapers' }
        }

        const result = yield* supervisor
          .dispatch({
            kind: 'show',
            // Inside the queue, just before the start: stamping shuffles a random
            // playlist's saved order, which the runner writes for the backend then.
            // The supervisor takes these placements as a promise
            placements: () =>
              Effect.runPromise(
                Effect.gen(function* () {
                  if (stampLastApplied) yield* playlists.stampLastApplied(id)
                  // Read again: the stamp may have reordered it
                  const { items } = (yield* playlists.getPlaylist({ id })) ?? playlist
                  const wallpaperId = yield* playlistLead(items.length > 0 ? items : playlist.items)
                  return [
                    {
                      screens,
                      item: {
                        kind: 'wallpaper-engine' as const,
                        wallpaperId,
                        playlistId: playlist.id,
                      },
                      paused: false,
                    },
                  ]
                }),
              ),
          })
          .pipe(Effect.orDie)
        return showOutcome(result)
      })

    // The playlist running on each screen that runs one, by id. A playlist that was
    // deleted is left out, even when a new one took its name
    const activePlaylists = Effect.gen(function* () {
      const active = [...supervisor.screens()].flatMap(([screen, { item, live }]) =>
        live && item.playlistId ? [{ screen, playlistId: item.playlistId }] : [],
      )
      const ids = [...new Set(active.map(({ playlistId }) => playlistId))]
      const found = yield* Effect.forEach(ids, (id) => playlists.getPlaylist({ id }), {
        concurrency: 'unbounded',
      })
      const names = new Map(
        found.flatMap((playlist) => (playlist ? [[playlist.id, playlist.name] as const] : [])),
      )
      return active.flatMap(({ screen, playlistId }) => {
        const name = names.get(playlistId)
        return name ? [{ id: playlistId, name, screen }] : []
      })
    })

    // Stop the playlist on the matching screens; the rest of each playlist keeps running
    const stopPlaylists = (input: { screen?: string; playlistId?: string }) =>
      Effect.gen(function* () {
        const active = yield* activePlaylists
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

          yield* Effect.orDie(supervisor.dispatch({ kind: 'stop', screens: playlistScreens }))

          if (remainingScreens.length > 0) {
            const result: ApplyResult = yield* startPlaylist(playlistId, remainingScreens, false)
            if (!result.success) return result
          }
        }

        return { success: true }
      })

    return {
      'playlist.list': () => playlists.getPlaylists,
      'playlist.get': ({ id }) => playlists.getPlaylist({ id }),
      'playlist.create': (playlist) =>
        playlists.createPlaylist(playlist).pipe(answer('Failed to create playlist')),
      'playlist.update': ({ id, playlist }) =>
        playlists.updatePlaylist(id, playlist).pipe(answer('Failed to update playlist')),
      'playlist.delete': ({ id }) =>
        playlists.deletePlaylist(id).pipe(answer('Failed to delete playlist')),
      'playlist.stop': (input) => stopPlaylists(input),
      // On one screen, or on every connected screen; in window mode, in the one window
      'playlist.start': ({ playlistId, screen }) =>
        startPlaylist(playlistId, screen ? [screen] : undefined, true),
      'playlist.active': () => activePlaylists,
    }
  }),
)
