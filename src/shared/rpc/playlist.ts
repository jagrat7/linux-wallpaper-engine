import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  PLAYLIST_MODE_VALUES,
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  type Playlist,
} from '../contracts/playlist'
import { WallpaperKey } from '../contracts/provider'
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

const PlaylistDraft = Schema.Struct({
  name: Schema.NonEmptyString,
  items: Schema.mutable(Schema.Array(WallpaperKey)),
  settings: PlaylistSettings,
})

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
  // Replace a playlist's name, settings and items. Screens remember a playlist by
  // name, so one playing a renamed playlist starts it again under the new name
  Rpc.make('playlist.update', {
    payload: { id: Schema.String, playlist: PlaylistDraft },
    success: contract<SuccessResult>(),
  }),
  Rpc.make('playlist.delete', {
    payload: PlaylistId,
    success: contract<SuccessResult>(),
  }),
  // Stop the playlist on one screen, every screen running one playlist, or all of them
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
  // The playlist running on each screen that runs one
  Rpc.make('playlist.active', {
    success: contract<{ id: string; name: string; screen: string }[]>(),
  }),
)
