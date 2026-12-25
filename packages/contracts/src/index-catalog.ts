import { Schema } from 'effect'

/**
 * The index catalogs: online catalogs read from one list file each publishes,
 * its index, and searched inside the app. Each is a provider and a remote of
 * its own. See docs/adr/0012-index-catalogs-are-searched-in-the-app.md.
 */
export const INDEX_CATALOG_IDS = ['dharmx', 'bjarneo'] as const
export type IndexCatalogId = (typeof INDEX_CATALOG_IDS)[number]

/** Where an index catalog publishes its index and keeps its images. */
export interface IndexCatalogSource {
  id: IndexCatalogId
  /** The GitHub repository that publishes the index, `owner/name`. */
  repository: string
  branch: string
  /** The index file, relative to the repository root. */
  index: string
  /**
   * Where the images and their previews are served from, when they are not in
   * the repository. Without it, files come from raw.githubusercontent.com.
   */
  mediaUrl?: string
}

/** dharmx/walls: images in the repository, listed in `docs/manifest.json`, its gallery's own index. */
export const DHARMX_SOURCE: IndexCatalogSource = {
  id: 'dharmx',
  repository: 'dharmx/walls',
  branch: 'main',
  index: 'docs/manifest.json',
}

/** bjarneo/wallpapers: an index in the repository, images and previews in object storage. */
export const BJARNEO_SOURCE: IndexCatalogSource = {
  id: 'bjarneo',
  repository: 'bjarneo/wallpapers',
  branch: 'main',
  index: 'wallpapers.json',
  // From the repository's deploy workflow (WALLPAPERS_BASE_URL); its .gitignore keeps images out of git
  mediaUrl: 'https://wallpapers.hel1.your-objectstorage.com',
}

/** Raw files of a repository on GitHub. */
export const GITHUB_RAW_URL = 'https://raw.githubusercontent.com'

// An index catalog's remote writes its download folder and its provider reads it.
// Both name files the same way, under the download folder:
//
//   <path>               the image, at its path in the index
//   .meta/<path>.json    what the index says about it: an IndexCatalogDownloadMeta

/** The folder in an index catalog's download folder that holds what the index said about each download. */
export const INDEX_CATALOG_META_FOLDER = '.meta'

/** What the index says about a downloaded image, saved beside it so the library shows its title and tags. */
export const IndexCatalogDownloadMeta = Schema.Struct({
  title: Schema.String,
  category: Schema.optional(Schema.String),
  tags: Schema.Array(Schema.String),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
})
export type IndexCatalogDownloadMeta = typeof IndexCatalogDownloadMeta.Type

/**
 * Resizes a remote image for the Browse grid, for catalogs that ship no
 * previews (dharmx). It is the proxy dharmx's own gallery uses, as
 * images.weserv.nl, its former name; a full image there is about 1 MB.
 */
export const INDEX_CATALOG_PREVIEW_PROXY_URL = 'https://wsrv.nl/'

/** The width the preview proxy resizes to, enough for a grid card on a 2x screen. */
export const INDEX_CATALOG_PREVIEW_WIDTH = 640

/** Results per Browse page. */
export const INDEX_CATALOG_PAGE_SIZE = 48

/** How long a saved index is used before it is checked again (the check is a 304 when unchanged). */
export const INDEX_CATALOG_TTL_MS = 30 * 60 * 1000

/**
 * How long a request may go without receiving anything before it fails: no
 * answer, or an answer that stops half way. A slow answer that keeps arriving
 * never times out, so bjarneo's 4.7 MB index loads on a slow connection.
 */
export const INDEX_CATALOG_IDLE_TIMEOUT_MS = 20_000
