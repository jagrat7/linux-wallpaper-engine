import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import { WORKSHOP_SORT_OPTIONS } from '@wallpaperx/contracts/workshop'
import type {
  WorkshopConnectionEvent,
  WorkshopDiscoverResult,
  WorkshopQueryResult,
  WorkshopStatus,
} from '../../main/services/workshop/workshop'
import { contract, WorkshopUnavailable } from './schema'

const WorkshopSort = Schema.Literals(WORKSHOP_SORT_OPTIONS.map((o) => o.value))
const WorkshopItem = { workshopId: Schema.String }

export const WorkshopRpcs = RpcGroup.make(
  Rpc.make('workshop.onConnectionEvent', {
    success: contract<WorkshopConnectionEvent>(),
    stream: true,
  }),
  Rpc.make('workshop.getItems', {
    payload: {
      search: Schema.optional(Schema.String),
      cursor: Schema.optional(Schema.String),
      sortBy: Schema.optional(WorkshopSort),
    },
    success: contract<WorkshopQueryResult>(),
    error: WorkshopUnavailable,
  }),
  Rpc.make('workshop.discover', {
    payload: {
      sortBy: Schema.optional(WorkshopSort),
      focusedSectionId: Schema.optional(Schema.String),
      page: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    },
    success: contract<WorkshopDiscoverResult>(),
    error: WorkshopUnavailable,
  }),
  Rpc.make('workshop.subscribe', {
    payload: WorkshopItem,
    success: Schema.Boolean,
    error: WorkshopUnavailable,
  }),
  Rpc.make('workshop.unsubscribe', {
    payload: WorkshopItem,
    success: Schema.Boolean,
    error: WorkshopUnavailable,
  }),
  Rpc.make('workshop.status', {
    payload: WorkshopItem,
    success: contract<WorkshopStatus | null>(),
    error: WorkshopUnavailable,
  }),
)
