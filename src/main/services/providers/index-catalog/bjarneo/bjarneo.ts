import type { Effect } from 'effect'
import { IndexCatalogProvider } from '../index-catalog'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import type { RemoteAction } from '@wallpaperx/contracts/remote'

/** The images downloaded from bjarneo's catalog (bjarneo/wallpapers), in `downloads/bjarneo`. */
export class BjarneoProvider extends IndexCatalogProvider {
  constructor(
    remote: { mutate(action: RemoteAction): Effect.Effect<MutationResult> },
    announce: () => void,
  ) {
    super('bjarneo', remote, announce)
  }
}
