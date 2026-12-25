import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

/** A search typed on the Browse page, and the source it was typed for. */
export interface BrowseSearch {
  remote: RemoteId
  query: string
}

/** The search to show on `remote`: empty when it was typed for another source. */
export const searchOn = (search: BrowseSearch, remote: RemoteId): string =>
  search.remote === remote ? search.query : ''

/**
 * The selected wallpaper while Browse shows `remote`. One picked on another
 * source is dropped, so its details panel closes and its Download never asks the wrong remote.
 */
export const selectionOn = <W extends Pick<Wallpaper, 'provider'>>(
  selected: W | null,
  remote: RemoteId,
): W | null => (selected?.provider === remote ? selected : null)
