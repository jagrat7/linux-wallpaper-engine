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
  entries: GitIndexEntry[]
  /** When it was last fetched or confirmed unchanged, in epoch ms. */
  checkedAt: number
  /** GitHub's ETag for the file, so a check is a 304 when nothing changed. */
  etag?: string
}
