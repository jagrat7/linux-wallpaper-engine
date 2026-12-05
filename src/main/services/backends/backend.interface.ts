import type { Backend, BackendAction, BackendState } from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'

/**
 * The outside programs that draw wallpapers, such as `linux-wallpaperengine`:
 * whether each is on this machine and starts, and installing one through the
 * system package manager (JAG-239).
 *
 * It has no `subscribe`. While an install runs, and when it ends, it announces
 * `wallpaper.getWallpapers` on the invalidation service, whose providers read
 * `query` again for the progress.
 */
export interface IBackendService {
  /**
   * Where each backend stands, by command: on PATH, whether it starts, how the
   * app would install it here when it is missing or broken, and the install
   * running for it or the last one that failed. Answers from lookups trusted
   * for a few seconds, so it is cheap to call on every library read.
   */
  query(backends: readonly Backend[]): Promise<Map<string, BackendState>>

  /**
   * Install a missing backend, reinstall a broken one, or cancel the install
   * running for it. Install and reinstall answer once the install has started;
   * its progress and outcome are in `query`. One install runs at a time.
   * Elevation goes through polkit (`pkexec`), so the app never sees a password.
   */
  mutate(action: BackendAction & { backend: Backend }): Promise<MutationResult>
}
