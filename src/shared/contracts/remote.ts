import type { WorkshopItem } from '../../main/services/workshop/workshop'
import type { ProviderId } from './provider'
import type { WallpaperKind } from './wallpaper'

/** A remote has the id of the provider whose library its downloads land in. See docs/adr/0004-remote-is-its-own-driver.md. */
export type RemoteId = Exclude<ProviderId, 'local'>

export interface RemoteStatus {
  state: 'ready' | 'unavailable'
  /** Why it is unavailable, e.g. "Steam is not running". */
  message?: string
  /** Downloads in progress. */
  downloads: { id: string; current: number; total: number }[]
}

export interface Option {
  label: string
  value: string
}

export interface FilterField {
  key: string
  label: string
  options: Option[]
}

export interface BrowseQuery {
  search?: string
  sort?: string
  filters?: Record<string, string>
  /** Whatever the last page handed back. */
  cursor?: string
}

/** One result on the Browse page: today's Workshop item, plus its kind. */
export type RemoteItem = WorkshopItem & { kind: WallpaperKind }

export interface RemotePage {
  items: RemoteItem[]
  nextCursor?: string
  total?: number
}

export interface RemoteControls {
  sorts: Option[]
  filters: FilterField[]
  /** Home view: each section is a title plus a ready-made query. */
  sections: { title: string; query: BrowseQuery }[]
}
