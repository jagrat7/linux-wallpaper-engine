import { Rpc, RpcGroup } from 'effect/rpc'
import {
  MakerAction,
  MakerProjectId,
  type MakerRender,
  type MakerResult,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
import { contract } from './schema'

export const MakerRpcs = RpcGroup.make(
  Rpc.make('maker.snapshot', { success: contract<MakerSnapshot>() }),
  Rpc.make('maker.mutate', { payload: MakerAction, success: contract<MakerResult>() }),
  Rpc.make('maker.render', { payload: { id: MakerProjectId }, success: contract<MakerRender>() }),
)
