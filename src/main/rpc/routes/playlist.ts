import { Effect, Predicate } from 'effect'
import type { ActivePlaylist } from '@wallpaperx/contracts/playlist'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  type ApplyResult,
  type MutationResult,
} from '@wallpaperx/contracts/wallpaper'
import { PlaylistRpcs } from '../../../shared/rpc/playlist'
import { PlaylistService } from '../../services/playlists/playlist'
import { ProviderService } from '../../services/providers/provider'
import { RotationService } from '../../services/rotation/rotation'
import { SupervisorService } from '../../services/supervisor/supervisor'
import { resolveAssetPath } from '../../utils/assets'
import { locate, searchPlaces } from '../../utils/places'

type RotationAnswer = Effect.Success<ReturnType<RotationService['Service']['dispatch']>>
type RotationFailure = RotationAnswer['failed'][number]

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

// What the user reads when a playlist cannot play and the reason has no message of its own
const FAILURES: Record<RotationFailure['reason'], string> = {
  'not-rotating': 'No playlist is playing there',
  'no-playlist': 'Playlist not found',
  'empty-playlist': 'Playlist has no wallpapers',
  'nothing-now': 'Nothing in this playlist plays with your desktop’s current theme',
  'nothing-playable': 'None of the playlist’s wallpapers are installed',
  'missing-backend': BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  'unusable-backend': 'The installed renderer is too old to play this playlist',
  failed: 'The playlist could not be started',
}

/** How a rotation command went: the screens it changed, or why it changed none. */
const rotationOutcome = ({ changed, failed: [failure] }: RotationAnswer): ApplyResult =>
  changed.length > 0 || !failure
    ? { success: true, screens: changed }
    : {
        success: false,
        error: failure.message ?? FAILURES[failure.reason],
        ...(failure.reason === 'missing-backend' && {
          missingBackend: true,
          wallpaperKind: failure.kind,
        }),
      }

export const PlaylistHandlers = PlaylistRpcs.toLayer(
  Effect.gen(function* () {
    const playlists = yield* PlaylistService
    const provider = yield* ProviderService
    const rotation = yield* RotationService
    const supervisor = yield* SupervisorService

    const startPlaylist = (playlistId: string, screen?: string) =>
      Effect.gen(function* () {
        const result = yield* rotation.dispatch({
          kind: 'start',
          playlistId,
          screens: screen ? [screen] : undefined,
        })
        const outcome = rotationOutcome(result)
        if (outcome.success) yield* playlists.stampLastApplied(playlistId)
        return outcome
      })

    // The playlist on each screen that plays one, by id, with the wallpaper it
    // shows. A playlist that was deleted is left out, even when a new one took its name
    const activePlaylists = Effect.gen(function* () {
      const rotations = [...rotation.rotations().values()]
      if (rotations.length === 0) return []
      const [all, wallpapers] = yield* Effect.all(
        [
          playlists.getPlaylists,
          provider
            .findWallpapers(rotations.map(({ wallpaperId }) => wallpaperId))
            .pipe(
              Effect.catch((error) =>
                Effect.as(Effect.logError('Looking up what playlists show failed:', error), []),
              ),
            ),
        ],
        { concurrency: 'unbounded' },
      )
      return rotations.flatMap(({ playlistId, half, ...shown }): ActivePlaylist[] => {
        const playlist = all.find(({ id }) => id === playlistId)
        const title = wallpapers.find(({ id }) => id === shown.wallpaperId)?.title ?? null
        return playlist
          ? [
              {
                id: playlistId,
                name: playlist.name,
                title,
                ...shown,
                ...(playlist.dayNight && { half }),
              },
            ]
          : []
      })
    })

    // End the playlist on the matching screens and clear them; other screens playing it go on
    const stopPlaylists = (input: { screen?: string; playlistId?: string }) =>
      Effect.gen(function* () {
        const screens = [...rotation.rotations().values()]
          .filter(
            ({ screen, playlistId }) =>
              (!input.screen || screen === input.screen) &&
              (!input.playlistId || playlistId === input.playlistId),
          )
          .map(({ screen }) => screen)
        if (screens.length === 0) return { success: true }
        yield* rotation.dispatch({ kind: 'stop', screens })
        yield* Effect.orDie(supervisor.dispatch({ kind: 'stop', screens }))
        return { success: true, screens }
      })

    // After a save or a delete, the screens playing the playlist take it up.
    // Uninterruptible, so a caller that goes away after the save still has them do it
    const thenReload = <A extends MutationResult, E>(
      playlistId: string,
      write: Effect.Effect<A, E>,
    ) =>
      write.pipe(
        Effect.tap(() => rotation.dispatch({ kind: 'reload', playlistId })),
        Effect.uninterruptible,
      )

    return {
      'playlist.list': () => playlists.getPlaylists,
      'playlist.get': ({ id }) => playlists.getPlaylist({ id }),
      'playlist.create': (playlist) =>
        playlists.createPlaylist(playlist).pipe(answer('Failed to create playlist')),
      'playlist.update': ({ id, playlist }) =>
        thenReload(id, playlists.updatePlaylist(id, playlist)).pipe(
          answer('Failed to update playlist'),
        ),
      'playlist.delete': ({ id }) =>
        thenReload(id, playlists.deletePlaylist(id)).pipe(answer('Failed to delete playlist')),
      'playlist.stop': (input) => stopPlaylists(input),
      'playlist.start': ({ playlistId, screen }) => startPlaylist(playlistId, screen),
      'playlist.step': ({ direction, screens }) =>
        Effect.map(rotation.dispatch({ kind: direction, screens }), rotationOutcome),
      'playlist.active': () => activePlaylists,
      'playlist.places': ({ search }) =>
        Effect.promise(() => searchPlaces(search, resolveAssetPath('cities.tsv'))),
      'playlist.locate': () => Effect.promise(() => locate()),
    }
  }),
)
