import type {
  FolderAction,
  ProviderAction,
  ProviderDescriptor,
  ProviderId,
  ProviderStatus,
  WallpaperKey,
} from '@wallpaperx/contracts/provider'
import type {
  Catalog,
  MutationResult,
  Wallpaper,
  WallpaperKind,
  WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import type { SavedWallpaper } from './provider.sql'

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
  query(options?: { fresh?: boolean }): Promise<Wallpaper[]>

  /**
   * Change the library on disk.
   * - `remove`: take a wallpaper out of it. `id` is the provider's own id, `Wallpaper.id`, not
   *   the key. The local provider moves the file to the trash; Steam asks the Steam remote to unsubscribe.
   * - `add-folder`, `remove-folder`: change the folders it reads. Only the local provider has
   *   any; the others refuse.
   */
  mutate(action: { kind: 'remove'; id: string } | FolderAction): Promise<MutationResult>
}

/**
 * The library: what every provider has on disk, kept in the database, and what
 * the library holds on each wallpaper. Each read and write on one wallpaper
 * rejects when the database cannot be reached.
 */
export interface IProviderService {
  /** The library by title. See `ProviderService.readLibrary`. */
  readLibrary(options?: { settled?: boolean }): Promise<Wallpaper[]>

  /** Every provider starts a fresh scan; the next `readLibrary` waits for it. */
  refreshLibrary(): void

  /** The library, and every provider with its status, wallpaper count and where its backends stand. */
  readCatalog(): Promise<Catalog>

  /** What the library holds on the wallpapers with these ids, in the order given. */
  findWallpapers(ids: readonly WallpaperKey[]): Promise<SavedWallpaper[]>

  /** The wallpaper in `folder`, by id and kind; null when no provider names the folder. */
  claimWallpaper(folder: string): Promise<{ id: WallpaperKey; kind: WallpaperKind } | null>

  /** Records that wallpaper `id` was applied now. */
  stampApplied(id: WallpaperKey): Promise<void>

  /** The user's overrides of wallpaper `id`; empty when it has none. */
  readOverrides(id: WallpaperKey): Promise<WallpaperOverrides>

  /** Replaces the user's overrides of wallpaper `id`; saving none clears them. */
  saveOverrides(id: WallpaperKey, overrides: WallpaperOverrides): Promise<void>

  /** Takes wallpaper `id` out of its provider's library. */
  removeWallpaper(key: WallpaperKey): Promise<MutationResult>

  /** Installs, reinstalls or cancels the install of a backend provider `id` needs. */
  mutateBackends(id: ProviderId, action: ProviderAction): Promise<MutationResult>
}
