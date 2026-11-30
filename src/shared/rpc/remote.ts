import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  REMOTE_IDS,
  type RemoteControls,
  type RemoteId,
  type RemotePage,
  type RemoteStatus,
} from '@wallpaperx/contracts/remote'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { contract, RemoteUnavailable } from './schema'

const RemoteTarget = { remote: Schema.Literals(REMOTE_IDS) }

const BrowseQuerySchema = Schema.Struct({
  search: Schema.optional(Schema.String),
  sort: Schema.optional(Schema.String),
  filters: Schema.optional(
    Schema.Record(Schema.String, Schema.mutable(Schema.Array(Schema.String))),
  ),
  cursor: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
})

const RemoteActionSchema = Schema.Struct({
  kind: Schema.Literals(['download', 'remove']),
  id: Schema.String,
})

/** One Effect RPC group serving every online catalog remote by `RemoteId` (ADR 0004). */
export const RemoteRpcs = RpcGroup.make(
  Rpc.make('remote.list', {
    success: contract<RemoteId[]>(),
  }),
  Rpc.make('remote.controls', {
    payload: RemoteTarget,
    success: contract<RemoteControls>(),
    error: RemoteUnavailable,
  }),
  Rpc.make('remote.status', {
    payload: RemoteTarget,
    success: contract<RemoteStatus>(),
    error: RemoteUnavailable,
  }),
  Rpc.make('remote.browse', {
    payload: {
      ...RemoteTarget,
      query: BrowseQuerySchema,
    },
    success: contract<RemotePage>(),
    error: RemoteUnavailable,
  }),
  Rpc.make('remote.mutate', {
    payload: {
      ...RemoteTarget,
      action: RemoteActionSchema,
    },
    success: contract<MutationResult>(),
    error: RemoteUnavailable,
  }),
)
