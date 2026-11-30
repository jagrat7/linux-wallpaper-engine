import type {
  BrowseQuery,
  RemoteControls,
  RemoteId,
  RemotePage,
  RemoteStatus,
} from '@wallpaperx/contracts/remote'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'

/**
 * One online catalog: search it, download from it, and take back what was
 * downloaded. The workshop service becomes the Steam remote.
 * See docs/adr/0004-remote-is-its-own-driver.md.
 *
 * A remote has no `subscribe`. When its status changes, it announces it on the
 * invalidation service, and the Browse page reads `status()` again.
 */
export interface IRemote {
  readonly id: RemoteId
  readonly controls: RemoteControls

  /** Can it be reached right now, and what is downloading. Answers at once. */
  status(): RemoteStatus

  /** One page of results. Rejects when `status()` is unavailable; the status says why. */
  browse(query: BrowseQuery): Promise<RemotePage>

  /** Download an item, or take back a download. Steam subscribes and unsubscribes. */
  mutate(action: { kind: 'download' | 'remove'; id: string }): Promise<MutationResult>
}
