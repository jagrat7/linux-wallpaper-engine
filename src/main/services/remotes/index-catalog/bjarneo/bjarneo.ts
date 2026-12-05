import { BJARNEO_SOURCE } from '@wallpaperx/contracts/index-catalog'
import { IndexCatalogRemote } from '../index-catalog'
import type { IndexCatalogDeps, IndexEntry } from '../index-catalog.types'
import { parseWallpapersJson } from './bjarneo.utils'

/**
 * bjarneo/wallpapers, an index catalog of about 3,000 images sorted by tone and
 * colour. Its `wallpapers.json` is in the repository; the images and their
 * 1024 px previews are in object storage. See
 * docs/adr/0012-index-catalogs-are-searched-in-the-app.md.
 */
export class BjarneoRemote extends IndexCatalogRemote {
  /** Tests pass their own `deps`. */
  constructor(deps: Partial<IndexCatalogDeps> = {}) {
    super(BJARNEO_SOURCE, deps)
  }

  protected parse(raw: unknown): IndexEntry[] {
    return parseWallpapersJson(raw)
  }
}

/** The one bjarneo remote. */
export const bjarneoRemote = new BjarneoRemote()
