import { Data, type Effect } from 'effect'
import type {
  FolderAction,
  ProviderDescriptor,
  ProviderStatus,
} from '@wallpaperx/contracts/provider'
import type { MutationResult, Wallpaper } from '@wallpaperx/contracts/wallpaper'

/**
 * Why the library refused an action, in words the UI shows, such as a preset
 * Steam cannot remove or a folder that is not there. The RPC handlers answer it
 * as a failed `MutationResult`.
 */
export class ProviderRejected extends Data.TaggedError('ProviderRejected')<{
  readonly message: string
}> {}

/**
 * Where the wallpapers in the library come from, such as Steam Workshop folders,
 * index catalogs or local folders. Reads the disk only; browsing and downloading
 * belong to a remote. What every provider shares is beside it: `readLibrary` merges
 * their scans into the database, and `provider.sql.ts` holds the library's rows and
 * each wallpaper's overrides. See docs/adr/0001-one-provider-interface.md.
 *
 * A provider has no `subscribe`. When its library changes on disk, it drops its
 * remembered scan and announces `wallpaper.getWallpapers` on the invalidation service.
 */
export interface IProvider {
  /** Its entry in `PROVIDER_DESCRIPTORS`, which also lists the providers not built yet. */
  readonly descriptor: ProviderDescriptor

  /** Can it be used right now. Answers at once, from what the last scan found. */
  status(): ProviderStatus

  /** The wallpapers on disk, which is the library. Remembered after the first scan; `fresh` rescans. */
  query(options?: { fresh?: boolean }): Effect.Effect<Wallpaper[], Error>

  /**
   * Change the library on disk. Fails with `ProviderRejected` when it cannot.
   * - `remove`: take a wallpaper out of it. `id` is the provider's own id, `Wallpaper.id`, not
   *   the key. The local provider moves the file to the trash; Steam asks the Steam remote to unsubscribe.
   * - `add-folder`, `remove-folder`: change the folders it reads. Only the local provider has
   *   any; the others refuse.
   */
  mutate(
    action: { kind: 'remove'; id: string } | FolderAction,
  ): Effect.Effect<MutationResult, ProviderRejected>
}
