import type { Effect, Fiber, FiberHandle, FiberMap } from 'effect'
import type { HttpClient } from 'effect/http'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'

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

/** What an index catalog's remote is made with; tests pass their own. */
export interface IndexCatalogOptions {
  /** The folder downloads land in, which the catalog's provider reads. */
  folder: () => Promise<string>
  /** The folder saved indexes are kept in. */
  indexFolder: () => Promise<string>
  emitStatusChange: () => void
  /** Announces that `controls` changed, once the index brings categories. */
  emitControlsChange: () => void
  /** How long a request may go without receiving anything. */
  timeoutMs: number
}

/** What the remote runs on, made in the scope it is made in. */
export interface IndexCatalogParts {
  client: HttpClient.HttpClient
  /** Forks into the remote's scope, with the context it was made in. */
  fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
  /** The timer that ends the current outage. */
  outageTimer: FiberHandle.FiberHandle
  /** The downloads in progress, by path, which `remove` interrupts. */
  downloads: FiberMap.FiberMap<string, MutationResult>
  /** Forks a download into `downloads`. */
  runDownload: (file: string, effect: Effect.Effect<MutationResult>) => Fiber.Fiber<MutationResult>
}

/** Everything a catalog's remote is built with. */
export type IndexCatalogDeps = IndexCatalogOptions & IndexCatalogParts

/** A download in progress. */
export interface CatalogDownload {
  current: number
  total: number
}

/** Why the catalog cannot be reached, while `active`. */
export interface CatalogOutage {
  message: string
  /** Outages in a row, which lengthen the next one. An outage that ran out still counts. */
  strikes: number
  /** Whether it lasts yet. Its timer ends it. */
  active: boolean
}
