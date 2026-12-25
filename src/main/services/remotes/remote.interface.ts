import type { Effect } from 'effect'
import type {
  BrowseQuery,
  RemoteAction,
  RemoteControls,
  RemoteId,
  RemotePage,
  RemoteStatus,
} from '@wallpaperx/contracts/remote'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import type { RemoteUnavailable } from '../../../shared/rpc/schema'

/**
 * One online catalog: search it, download from it, and take back what was
 * downloaded. See docs/adr/0004-remote-is-its-own-driver.md.
 *
 * A remote has no `subscribe`. When its status changes, it announces it on the
 * invalidation service, and the Browse page reads `status()` again. Its timers
 * and downloads run in the scope it was made in, and stop when that closes.
 */
export interface IRemote {
  readonly id: RemoteId
  readonly controls: RemoteControls

  /** Can it be reached right now, and what is downloading. Answers at once. */
  status(): RemoteStatus

  /** One page of results. Fails with `RemoteUnavailable` when `status()` is unavailable; the status says why. */
  browse(query: BrowseQuery): Effect.Effect<RemotePage, RemoteUnavailable>

  /** Download an item, or take back a download. Steam subscribes and unsubscribes. */
  mutate(action: RemoteAction): Effect.Effect<MutationResult>
}
