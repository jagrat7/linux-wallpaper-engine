import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import { BACKEND_ACTION_KINDS, PROVIDER_IDS } from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { contract } from './schema'

/**
 * Acting on a provider as a whole, beside `wallpaper.*` for its library. What
 * each provider is and where its backends stand is read from `wallpaper.getWallpapers`.
 */
export const ProviderRpcs = RpcGroup.make(
  // Install a provider's missing backend, reinstall a broken one, or cancel the install.
  // Answers once it has started; progress is in getWallpapers' providers, announced as it moves
  Rpc.make('provider.mutate', {
    payload: {
      provider: Schema.Literals(PROVIDER_IDS),
      action: Schema.Struct({ kind: Schema.Literals(BACKEND_ACTION_KINDS) }),
    },
    success: contract<MutationResult>(),
  }),
)
