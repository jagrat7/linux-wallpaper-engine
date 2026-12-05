import { dharmxRemote } from '../../../remotes/remote'
import { IndexCatalogProvider } from '../index-catalog'

/** The images downloaded from dharmx's catalog (dharmx/walls), in `downloads/dharmx`. */
class DharmxProvider extends IndexCatalogProvider {
  constructor() {
    super('dharmx', dharmxRemote)
  }
}

/** The one dharmx provider. */
export const dharmxProvider = new DharmxProvider()
