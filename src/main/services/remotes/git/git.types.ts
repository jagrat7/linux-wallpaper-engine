import type { GitIndexFormat, GitRepository } from '@wallpaperx/contracts/git'

/**
 * One image in a repository's index, cut down to what browsing reads. Each
 * index format maps onto it, and only this is saved, so bjarneo/wallpapers'
 * 34 MB index (93% generated colour themes) is saved in about 1 MB.
 */
export interface GitIndexEntry {
  /** The image, relative to the repository root, such as `abstract/foo.png`. */
  path: string
  title: string
  /** dharmx/walls' folder, or bjarneo/wallpapers' `theme`. */
  category?: string
  /** `dark` or `light`, in bjarneo/wallpapers. */
  tone?: string
  /** The dominant colour bucket, in bjarneo/wallpapers. */
  color?: string
  tags: string[]
  width?: number
  height?: number
  bytes?: number
  /** A ready-made preview, relative to where the repository serves images. */
  preview?: string
}

/** A repository's index, as it is saved on disk between launches. */
export interface GitIndex {
  slug: string
  /** The index file it was read from, and its shape, so a repository the user added is probed once. */
  index: string
  format: GitIndexFormat
  entries: GitIndexEntry[]
  /** When it was last fetched or confirmed unchanged, in epoch ms. */
  checkedAt: number
  /** GitHub's ETag for the file, so a check is a 304 when nothing changed. */
  etag?: string
}

/** What a download saves beside the image, so the git provider can show it as the index did. */
export type GitDownloadMeta = Pick<
  GitIndexEntry,
  'title' | 'category' | 'tags' | 'width' | 'height'
>

/** What the git remote talks to; tests pass their own. */
export interface GitRemoteDeps {
  fetch: typeof fetch
  /** The repositories in settings. */
  repositories: () => readonly GitRepository[]
  /** The folder downloads land in, which the git provider reads. */
  folder: () => string
  /** The folder saved indexes are kept in. */
  indexFolder: () => string
  emitStatusChange: () => void
  /** Announces that `controls` changed, once an index brings new categories. */
  emitControlsChange: () => void
  now: () => number
}

/** A download in progress. */
export interface GitDownload {
  current: number
  total: number
  abort: AbortController
}

/** Why GitHub cannot be used, until when. */
export interface GitOutage {
  message: string
  until: number
  /** Outages in a row, which lengthen the next one. */
  strikes: number
}
