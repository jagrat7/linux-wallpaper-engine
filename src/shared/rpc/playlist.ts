import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import { PlaylistDraft, type ActivePlaylist, type Playlist } from '@wallpaperx/contracts/playlist'
import type { ApplyResult } from '../../main/services/wallpaper/wallpaper'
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
  // Replace a playlist's name, settings and items. Screens rotating it name it
  // by id, so they keep it through a rename; each rebuilds its play order and
  // keeps the item it shows
  Rpc.make('playlist.update', {
    payload: { id: Schema.String, playlist: PlaylistDraft },
    success: contract<SuccessResult>(),
  }),
  // Delete a playlist. Its screens stop rotating and keep the wallpaper they show
  Rpc.make('playlist.delete', {
    payload: PlaylistId,
    success: contract<SuccessResult>(),
  }),
  // Stop a playlist, on one screen or all it rotates on: the rotation ends and
  // the screen is cleared, as Stop does for a wallpaper
  Rpc.make('playlist.stop', {
    payload: {
      screen: Schema.optional(Schema.String),
      playlistId: Schema.optional(Schema.String),
    },
    success: contract<ApplyResult>(),
  }),
  // Start a playlist on a screen, or on every screen, replacing whatever they
  // show or rotate in one command
  Rpc.make('playlist.start', {
    payload: {
      playlistId: Schema.String,
      screen: Schema.optional(Schema.String),
    },
    success: contract<ApplyResult>(),
  }),
  // Show the next or previous item now, on the screens named or every rotating
  // one. A paused screen stays paused on the new item
  Rpc.make('playlist.step', {
    payload: {
      direction: Schema.Literals(['next', 'previous']),
      screens: Schema.optional(Schema.mutable(Schema.Array(Schema.String))),
    },
    success: contract<SuccessResult>(),
  }),
  // The playlist rotating on each screen that runs one, with the item it shows
  Rpc.make('playlist.active', { success: contract<ActivePlaylist[]>() }),
)
