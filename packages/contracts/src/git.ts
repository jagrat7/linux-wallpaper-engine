import { Schema } from 'effect'

/**
 * The shapes of index file the git remote reads. A repository is browsed through
 * the index it ships; it is never cloned. See docs/adr/0013-git-repositories-browse-their-index.md.
 *
 * - `walls-manifest`: `docs/manifest.json` in dharmx/walls, `{ categories, files }`.
 * - `wallpapers-json`: `wallpapers.json` in bjarneo/wallpapers, an object keyed by image path.
 */
export const GIT_INDEX_FORMATS = ['walls-manifest', 'wallpapers-json'] as const
export type GitIndexFormat = (typeof GIT_INDEX_FORMATS)[number]

/**
 * A git repository of wallpapers the user browses, saved in settings. One the
 * user adds names only its slug; the git remote finds its index on first
 * browse, from `GIT_INDEX_CANDIDATES` on its default branch.
 */
export interface GitRepository {
  /** `owner/name` on GitHub, such as `dharmx/walls`. Part of each wallpaper's id. */
  slug: string
  /** The branch the index and files are read from; the default branch when left out. */
  branch?: string
  /** The index file, relative to the repository root. */
  index?: string
  format?: GitIndexFormat
  /**
   * Where the images and their previews are served from, when they are not in
   * the repository: bjarneo/wallpapers keeps them in object storage. Without it,
   * files come from raw.githubusercontent.com.
   */
  mediaUrl?: string
}

/** The repositories every install starts with. */
export const DEFAULT_GIT_REPOSITORIES: readonly GitRepository[] = [
  { slug: 'dharmx/walls', branch: 'main', index: 'docs/manifest.json', format: 'walls-manifest' },
  {
    slug: 'bjarneo/wallpapers',
    branch: 'main',
    index: 'wallpapers.json',
    format: 'wallpapers-json',
    // From the repository's deploy workflow (WALLPAPERS_BASE_URL); its .gitignore keeps images out of git
    mediaUrl: 'https://wallpapers.hel1.your-objectstorage.com',
  },
]

/** Where a repository's index is looked for when one is added, in order. */
export const GIT_INDEX_CANDIDATES: readonly { index: string; format: GitIndexFormat }[] = [
  { index: 'docs/manifest.json', format: 'walls-manifest' },
  { index: 'wallpapers.json', format: 'wallpapers-json' },
]

/** `owner/name`, as GitHub allows them. */
export const GIT_REPOSITORY_SLUG = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/

/** Raw files of a repository on GitHub. */
export const GITHUB_RAW_URL = 'https://raw.githubusercontent.com'

/** The ref raw.githubusercontent.com reads as a repository's default branch. */
export const GITHUB_DEFAULT_BRANCH = 'HEAD'

// The git remote writes the git download folder and the git provider reads it.
// Both name files the same way, under the download folder:
//
//   <owner>/<name>/<path>               the image, at its path in the repository
//   .meta/<owner>/<name>/<path>.json    what the index says about it: a GitDownloadMeta

/** The folder in the git download folder that holds what the index said about each download. */
export const GIT_META_FOLDER = '.meta'

/** What the index says about a downloaded image, saved beside it so the library shows its title and tags. */
export const GitDownloadMeta = Schema.Struct({
  title: Schema.String,
  category: Schema.optional(Schema.String),
  tags: Schema.Array(Schema.String),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
})
export type GitDownloadMeta = typeof GitDownloadMeta.Type

/**
 * Resizes a remote image for the Browse grid, for repositories that ship no
 * previews (dharmx/walls). It is the proxy dharmx/walls' own gallery uses; a
 * full image there is about 1 MB.
 */
export const GIT_PREVIEW_PROXY_URL = 'https://wsrv.nl/'

/** The width the preview proxy resizes to, enough for a grid card on a 2x screen. */
export const GIT_PREVIEW_WIDTH = 640

/** Results per Browse page. */
export const GIT_PAGE_SIZE = 48

/** How long a saved index is used before it is checked against GitHub again (the check is a 304 when unchanged). */
export const GIT_INDEX_TTL_MS = 30 * 60 * 1000
