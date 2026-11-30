import { Rpc, RpcGroup } from 'effect/rpc'
import type { UpdateCheck, UpdateDownloadStatus } from '@wallpaperx/contracts/app'
import { contract } from './schema'

export const AppInfoRpcs = RpcGroup.make(
  Rpc.make('app.checkUpdate', { success: contract<UpdateCheck>() }),
  Rpc.make('app.updateStatus', { success: contract<UpdateDownloadStatus>() }),
  // Returns at once; the banner follows progress through updateStatus
  Rpc.make('app.downloadUpdate'),
  Rpc.make('app.installUpdate'),
)
