import type { ProviderId } from './provider'
import type { WallpaperKind } from './wallpaper'
import type { WorkshopItem } from './workshop'

/** Every online catalog id. A remote shares the id of the provider whose library its downloads land in. See docs/adr/0004-remote-is-its-own-driver.md. */
export const REMOTE_IDS = [
  'steam',
  'wallhaven',
  'dharmx',
  'bjarneo',
] as const satisfies readonly Exclude<ProviderId, 'local'>[]
export type RemoteId = (typeof REMOTE_IDS)[number]

/** The folder in the app's data folder that remotes download into, one folder per remote, such as `downloads/wallhaven`. */
export const REMOTE_DOWNLOADS_FOLDER = 'downloads'

export interface RemoteDownload {
  id: string
  current: number
  total: number
}

export interface RemoteStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "Steam is not running". */
  message?: string
  /** Downloads in progress. */
  downloads: RemoteDownload[]
}

export interface Option {
  label: string
  value: string
}

export interface FilterField {
  key: string
  label: string
  options: Option[]
  multi?: boolean
}

export interface BrowseQuery {
  search?: string
  sort?: string
  filters?: Record<string, string[]>
  /** Whatever the last page handed back. */
  cursor?: string
  /** Maximum number of items to return for a one-shot preview; limited queries omit `nextCursor`. */
  limit?: number
}

/** One result on the Browse page: today's Workshop item, plus its kind. */
export type RemoteItem = WorkshopItem & { kind: WallpaperKind }

export interface RemotePage {
  items: RemoteItem[]
  nextCursor?: string
  total?: number
  /** Number of items per page when the remote supports numbered paging. */
  pageSize?: number
}

export interface RemoteSection {
  id: string
  title: string
  query: BrowseQuery
}

export interface RemoteControls {
  sorts: Option[]
  filters: FilterField[]
  /** Home view: each section is a title plus a ready-made query. */
  sections: RemoteSection[]
}

export type RemoteAction = { kind: 'download' | 'remove'; id: string }

/**
 * Raised by a remote when its online catalog cannot be reached (for example,
 * Steam is not running or the network is down).
 */
export class RemoteUnavailableError extends Error {
  readonly _tag = 'RemoteUnavailableError'

  constructor(message: string) {
    super(message)
    this.name = 'RemoteUnavailableError'
  }
}

export const isRemoteUnavailableError = (error: unknown): error is RemoteUnavailableError =>
  error instanceof RemoteUnavailableError
