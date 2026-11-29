import type { Wallpaper, WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'
import type {
  MutationResult,
  ActiveWallpaperEntry,
  ApplyResult,
  DebugInfo,
  OverrideMutation,
  ServiceAction,
  ApplyTarget,
} from './wallpaper.types'

// ── Wallpaper service — what the library holds and what each screen shows ──

export interface IWallpaperService {
  /**
   * The library from the database, by title, each with when it was last applied.
   * Answers at once when the database lists wallpapers; the scan reconciles in
   * the background and announces `wallpaper.getWallpapers` when it changes them.
   * `settled` waits for that scan first, for callers that act on the wallpapers,
   * such as probes, so none whose files went since the last launch slips in.
   */
  catalog(options?: { settled?: boolean }): Promise<{ wallpapers: Wallpaper[] }>

  /**
   * What each screen shows: wallpaper, title, thumbnail, playlist and paused
   * state. Never waits on a library scan, so it answers right after launch.
   * Once restore has run, leaves out screens saved without a running backend.
   */
  getActive(): Promise<ActiveWallpaperEntry[]>

  /** Put something on screens: a wallpaper, a random one or a playlist; or reapply or restore the current ones. */
  apply(target: ApplyTarget): Promise<ApplyResult>

  /**
   * Stop one screen, several, or all of them; a rotating screen's playlist ends
   * too. In window mode a named screen stands for the window as well, unless
   * `exact`, for callers that already know the screens, such as a playlist's.
   */
  stop(screen?: string | string[], options?: { exact?: boolean }): Promise<MutationResult>

  /** Freeze (SIGSTOP) or resume (SIGCONT) one screen, several, or all of them. */
  setPaused(paused: boolean, screen?: string | string[]): Promise<MutationResult>

  /**
   * Read, save or reset one wallpaper's overrides, by its id. A screen showing it
   * starts again with them. Its compatibility is separate and stays as it was.
   */
  overrides(mutation: OverrideMutation): Promise<WallpaperOverrides | void>

  /** Debug logs, cache invalidation and cleanup. */
  diagnose(action: ServiceAction): Promise<DebugInfo | MutationResult | void>
}
