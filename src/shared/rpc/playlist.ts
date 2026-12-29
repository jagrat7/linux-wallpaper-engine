import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  PlaylistDraft,
  type ActivePlaylist,
  type Playlist,
  type Place,
} from '@wallpaperx/contracts/playlist'
import type { ApplyResult } from '@wallpaperx/contracts/wallpaper'
import { contract, type SuccessResult } from './schema'

const PlaylistId = { id: Schema.String }

export const PlaylistRpcs = RpcGroup.make(
  Rpc.make('playlist.list', { success: contract<Playlist[]>() }),
  Rpc.make('playlist.get', {
    payload: PlaylistId,
    success: contract<Playlist | null>(),
  }),
  // Create a playlist; the result carries its id
  Rpc.make('playlist.create', {
    payload: PlaylistDraft,
    success: contract<SuccessResult & { id?: string }>(),
  }),
  // Replace a playlist's name, settings and items. Screens playing it take the
  // change up at once and keep the wallpaper they show while it is still in it
  Rpc.make('playlist.update', {
    payload: { id: Schema.String, playlist: PlaylistDraft },
    success: contract<SuccessResult>(),
  }),
  Rpc.make('playlist.delete', {
    payload: PlaylistId,
    success: contract<SuccessResult>(),
  }),
  // Stop the playlist on one screen, every screen playing one playlist, or all of
  // them, and clear those screens, as Stop does for a wallpaper
  Rpc.make('playlist.stop', {
    payload: {
      screen: Schema.optional(Schema.String),
      playlistId: Schema.optional(Schema.String),
    },
    success: contract<ApplyResult>(),
  }),
  // Start a playlist on one screen, or on every screen when left out
  Rpc.make('playlist.start', {
    payload: {
      playlistId: Schema.String,
      screen: Schema.optional(Schema.String),
    },
    success: contract<ApplyResult>(),
  }),
  // Show the next or previous item now, on the screens named or every one playing
  // a playlist. A paused screen stays paused on the new item
  Rpc.make('playlist.step', {
    payload: {
      direction: Schema.Literals(['next', 'previous']),
      screens: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
    },
    success: contract<SuccessResult>(),
  }),
  // The playlist on each screen that plays one, with the wallpaper it shows
  Rpc.make('playlist.active', { success: contract<ActivePlaylist[]>() }),
  // The cities a search may mean, from a list the app ships; for a blank one, the city of the
  // system's timezone, if it has one. Read on this machine, never looked up online
  Rpc.make('playlist.places', {
    payload: { search: Schema.String },
    success: contract<Place[]>(),
  }),
  // Looks up the city of this machine's internet address online, so only once the user allows
  // it; null when it cannot be found
  Rpc.make('playlist.locate', { success: contract<Place | null>() }),
)
