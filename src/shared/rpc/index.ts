import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import { AppInfoRpcs } from './app'
import { DisplayRpcs } from './display'
import { InvalidationRpcs } from './invalidation'
import { MakerRpcs } from './maker'
import { PlaylistRpcs } from './playlist'
import { ProviderRpcs } from './provider'
import { RemoteRpcs } from './remote'
import { SettingsRpcs } from './settings'
import { WallpaperRpcs } from './wallpaper'
import { WindowRpcs } from './window'

export const HealthRpcs = RpcGroup.make(
  Rpc.make('health', { success: Schema.Struct({ status: Schema.String }) }),
)

/** Every procedure the main process serves, to the UI, tests and (later) the CLI. */
export const AppRpcs = HealthRpcs.merge(
  AppInfoRpcs,
  DisplayRpcs,
  InvalidationRpcs,
  MakerRpcs,
  PlaylistRpcs,
  ProviderRpcs,
  RemoteRpcs,
  SettingsRpcs,
  WallpaperRpcs,
  WindowRpcs,
)

export type AppRpc = RpcGroup.Rpcs<typeof AppRpcs>

/** The input a procedure takes, as callers build it. */
export type RpcInput<Rpcs extends Rpc.Any, Tag extends Rpcs['_tag']> = Rpc.Payload<
  Rpc.ExtractTag<Rpcs, Tag>
>

/** What a procedure succeeds with; for a stream, the stream itself. */
export type RpcOutput<Rpcs extends Rpc.Any, Tag extends Rpcs['_tag']> = Rpc.Success<
  Rpc.ExtractTag<Rpcs, Tag>
>

/** The rest arguments of a call: the input, which can be left out when the procedure takes none. */
export type RpcInputArgs<Rpcs extends Rpc.Any, Tag extends Rpcs['_tag']> = [
  RpcInput<Rpcs, Tag>,
] extends [void | undefined]
  ? [input?: undefined]
  : [input: RpcInput<Rpcs, Tag>]
