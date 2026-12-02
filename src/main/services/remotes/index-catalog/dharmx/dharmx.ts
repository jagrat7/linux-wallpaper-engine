import { DHARMX_SOURCE } from '@wallpaperx/contracts/index-catalog'
import { IndexCatalogRemote } from '../index-catalog'
import type { IndexCatalogDeps, IndexEntry } from '../index-catalog.types'
import { parseWallsManifest } from './dharmx.utils'

/**
 * dharmx/walls, an index catalog of about 1,600 images kept in the repository
 * and listed in `docs/manifest.json`, the index its own gallery reads. It ships
 * no previews, so the grid's come from the preview proxy. See
 * docs/adr/0012-index-catalogs-are-searched-in-the-app.md.
 */
export class DharmxRemote extends IndexCatalogRemote {
  /** Tests pass their own `deps`. */
  constructor(deps: Partial<IndexCatalogDeps> = {}) {
    super(DHARMX_SOURCE, deps)
  }

  protected parse(raw: unknown): IndexEntry[] {
    return parseWallsManifest(raw)
  }
}

/** The one dharmx remote. */
export const dharmxRemote = new DharmxRemote()
