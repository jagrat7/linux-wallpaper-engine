/**
 * One image in a catalog's index, cut down to what browsing reads. Each index
 * format maps onto it, and only this is saved, so bjarneo's 35.7 MB index (93%
 * generated colour themes) is saved in about 1.2 MB.
 */
export interface IndexEntry {
  /** The image, relative to where the catalog serves images, such as `abstract/foo.png`. */
  path: string
  title: string
  /** dharmx's folder, or bjarneo's `theme`. */
  category?: string
  /** `dark` or `light`, in bjarneo. */
  tone?: string
  /** The dominant colour bucket, in bjarneo. */
  color?: string
  tags: string[]
  width?: number
  height?: number
  bytes?: number
  /** A ready-made preview, relative to where the catalog serves images. */
  preview?: string
}

/** A catalog's index, as it is saved on disk between launches. */
export interface SavedIndex {
  /** The index file it was read from, so a saved copy of another file is never used. */
  index: string
  entries: IndexEntry[]
  /** When it was last fetched or confirmed unchanged, in epoch ms. */
  checkedAt: number
  /** GitHub's ETag for the file, so a check is a 304 when nothing changed. */
  etag?: string
}

/** What an index catalog's remote talks to; tests pass their own. */
export interface IndexCatalogDeps {
  fetch: typeof fetch
  /** The folder downloads land in, which the catalog's provider reads. */
  folder: () => Promise<string>
  /** The folder saved indexes are kept in. */
  indexFolder: () => Promise<string>
  emitStatusChange: () => void
  /** Announces that `controls` changed, once the index brings categories. */
  emitControlsChange: () => void
  now: () => number
  /** How long a request may go without receiving anything. */
  timeoutMs: number
}

/** A download in progress. */
export interface CatalogDownload {
  current: number
  total: number
  abort: AbortController
}

/** Why the catalog cannot be reached, until when. */
export interface CatalogOutage {
  message: string
  until: number
  /** Outages in a row, which lengthen the next one. */
  strikes: number
}
