import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import type { Display } from '@wallpaperx/contracts/display'
import { contract } from './schema'

export const DisplayRpcs = RpcGroup.make(
  Rpc.make('display.list', { success: contract<Display[]>() }),
  Rpc.make('display.session', {
    success: Schema.Struct({ type: Schema.Literals(['x11', 'wayland', 'unknown']) }),
  }),
  Rpc.make('display.maxRefreshRate', {
    success: Schema.Struct({ maxRefreshRate: Schema.Number }),
  }),
)
