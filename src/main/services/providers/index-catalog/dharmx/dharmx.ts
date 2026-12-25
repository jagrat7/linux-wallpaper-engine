import type { Effect } from 'effect'
import { IndexCatalogProvider } from '../index-catalog'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import type { RemoteAction } from '@wallpaperx/contracts/remote'

/** The images downloaded from dharmx's catalog (dharmx/walls), in `downloads/dharmx`. */
export class DharmxProvider extends IndexCatalogProvider {
  constructor(
    remote: { mutate(action: RemoteAction): Effect.Effect<MutationResult> },
    announce: () => void,
  ) {
    super('dharmx', remote, announce)
  }
}
