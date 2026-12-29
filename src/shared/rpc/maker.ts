import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'
import {
  MakerAction,
  MakerProjectId,
  MakerVideoInput,
  type MakerRender,
  type MakerResult,
  type MakerSnapshot,
  type MakerVideoProgress,
} from '@wallpaperx/contracts/maker'
import { contract } from './schema'

/** Why a video was not written, for the person who asked for it. */
export class VideoFailed extends Schema.TaggedError<VideoFailed>()('VideoFailed', {
  message: Schema.String,
}) {}

export const MakerRpcs = RpcGroup.make(
  Rpc.make('maker.snapshot', { success: contract<MakerSnapshot>() }),
  Rpc.make('maker.mutate', { payload: MakerAction, success: contract<MakerResult>() }),
  Rpc.make('maker.render', { payload: { id: MakerProjectId }, success: contract<MakerRender>() }),
  Rpc.make('maker.renderVideo', {
    payload: MakerVideoInput,
    success: contract<MakerVideoProgress>(),
    error: VideoFailed,
    stream: true,
  }),
)
