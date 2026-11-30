import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  PLAYLIST_MODE_VALUES,
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  type Playlist,
} from '../contracts/playlist'
import { EngineOverrides } from '../contracts/wallpaper'
import type { ApplyResult } from '../../main/services/wallpaper/wallpaper'
import { contract, type SuccessResult } from './schema'

const PlaylistSettings = Schema.Struct({
  delay: Schema.Number.check(Schema.isGreaterThanOrEqualTo(1)),
  timeunit: Schema.Literals(PLAYLIST_TIME_UNIT_VALUES),
  mode: Schema.Literals(PLAYLIST_MODE_VALUES),
  order: Schema.Literals(PLAYLIST_ORDER_VALUES),
  updateonpause: Schema.Boolean,
  videosequence: Schema.Boolean,
  overrides: Schema.optional(EngineOverrides),
})

const PlaylistInput = Schema.Struct({
  name: Schema.NonEmptyString,
  items: Schema.mutable(Schema.Array(Schema.String)),
  settings: PlaylistSettings,
})

const PlaylistName = { name: Schema.String }

export const PlaylistRpcs = RpcGroup.make(
  Rpc.make('playlist.list', { success: contract<Playlist[]>() }),
  Rpc.make('playlist.get', { payload: PlaylistName, success: contract<Playlist | null>() }),
  Rpc.make('playlist.create', { payload: PlaylistInput, success: contract<SuccessResult>() }),
  Rpc.make('playlist.update', {
    payload: { name: Schema.String, playlist: PlaylistInput },
    success: contract<SuccessResult>(),
  }),
  Rpc.make('playlist.delete', { payload: PlaylistName, success: contract<SuccessResult>() }),
  // Stop the playlist on one screen, every screen running one playlist, or all of them
  Rpc.make('playlist.stop', {
    payload: {
      screen: Schema.optional(Schema.String),
      playlistName: Schema.optional(Schema.String),
    },
    success: contract<ApplyResult>(),
  }),
  // Start a playlist on one screen, or on every screen when left out
  Rpc.make('playlist.start', {
    payload: { playlistName: Schema.String, screen: Schema.optional(Schema.String) },
    success: contract<ApplyResult>(),
  }),
  // The playlist running on each screen that runs one
  Rpc.make('playlist.active', { success: contract<{ name: string; screen: string }[]>() }),
)
