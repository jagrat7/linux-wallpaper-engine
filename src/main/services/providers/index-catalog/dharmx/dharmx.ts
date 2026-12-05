import { IndexCatalogProvider } from '../index-catalog'
import { remoteOf } from '../../provider.utils'

/** The images downloaded from dharmx's catalog (dharmx/walls), in `downloads/dharmx`. */
class DharmxProvider extends IndexCatalogProvider {
  constructor() {
    super('dharmx', remoteOf('dharmx'))
  }
}

/** The one dharmx provider. */
export const dharmxProvider = new DharmxProvider()
