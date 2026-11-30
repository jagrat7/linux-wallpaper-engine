import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'
import {
  BACKEND_ACTION_KINDS,
  FOLDER_ACTION_KINDS,
  PROVIDER_IDS,
  REPOSITORY_ACTION_KINDS,
} from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { contract } from './schema'

/**
 * Acting on a provider as a whole, beside `wallpaper.*` for its library. What
 * each provider is and where its backends stand is read from `wallpaper.getWallpapers`.
 */
export const ProviderRpcs = RpcGroup.make(
  // Install a provider's missing backend, reinstall a broken one, or cancel the install.
  // Answers once it has started; progress is in getWallpapers' providers, announced as it moves.
  // Or add or remove a folder the local provider reads; the list is settings.get's localFolders.
  // Or add or remove a repository the git remote browses; the list is settings.get's gitRepositories
  Rpc.make('provider.mutate', {
    payload: {
      provider: Schema.Literals(PROVIDER_IDS),
      action: Schema.Union([
        Schema.Struct({ kind: Schema.Literals(BACKEND_ACTION_KINDS) }),
        Schema.Struct({
          kind: Schema.Literals(FOLDER_ACTION_KINDS),
          path: Schema.String.check(Schema.isNonEmpty()),
        }),
        Schema.Struct({
          kind: Schema.Literals(REPOSITORY_ACTION_KINDS),
          slug: Schema.String.check(Schema.isNonEmpty()),
        }),
      ]),
    },
    success: contract<MutationResult>(),
  }),
)
