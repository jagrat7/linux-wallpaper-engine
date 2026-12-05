import { bjarneoRemote } from '../../../remotes/remote'
import { IndexCatalogProvider } from '../index-catalog'

/** The images downloaded from bjarneo's catalog (bjarneo/wallpapers), in `downloads/bjarneo`. */
class BjarneoProvider extends IndexCatalogProvider {
  constructor() {
    super('bjarneo', bjarneoRemote)
  }
}

/** The one bjarneo provider. */
export const bjarneoProvider = new BjarneoProvider()
