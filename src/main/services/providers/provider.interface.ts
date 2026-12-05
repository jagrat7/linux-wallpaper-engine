import type { ProviderId, ProviderStatus } from '@wallpaperx/contracts/provider'
import type { MutationResult, Wallpaper } from '@wallpaperx/contracts/wallpaper'

/**
 * Where the wallpapers in the library come from, such as Steam Workshop folders,
 * git repositories or local folders. Reads the disk only; browsing and downloading
 * belong to a remote. What every provider shares is beside it: `readLibrary` merges
 * their scans into the database, and `provider.sql.ts` holds the library's rows and
 * each wallpaper's overrides. See docs/adr/0001-one-provider-interface.md.
 *
 * A provider has no `subscribe`. When its library changes on disk, it drops its
 * remembered scan and announces `wallpaper.getWallpapers` on the invalidation service.
 */
export interface IProvider {
  readonly descriptor: {
    id: ProviderId
    label: string
    /** Has an online catalog to browse and download from. Its remote has the same id. */
    hasRemote: boolean
  }

  /** Can it be used right now. Answers at once, from what the last scan found. */
  status(): ProviderStatus

  /** The wallpapers on disk, which is the library. Remembered after the first scan; `fresh` rescans. */
  query(options?: { fresh?: boolean }): Promise<Wallpaper[]>

  /**
   * Take a wallpaper out of the library. `id` is the provider's own id, `Wallpaper.id`, not the key.
   * A local folder deletes the file; Steam asks the Steam remote to unsubscribe.
   */
  mutate(action: { kind: 'remove'; id: string }): Promise<MutationResult>
}
