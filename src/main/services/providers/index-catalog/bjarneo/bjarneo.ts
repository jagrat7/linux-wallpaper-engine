import { IndexCatalogProvider } from '../index-catalog'
import { remoteOf } from '../../provider.utils'

/** The images downloaded from bjarneo's catalog (bjarneo/wallpapers), in `downloads/bjarneo`. */
class BjarneoProvider extends IndexCatalogProvider {
  constructor() {
    super('bjarneo', remoteOf('bjarneo'))
  }
}

/** The one bjarneo provider. */
export const bjarneoProvider = new BjarneoProvider()
