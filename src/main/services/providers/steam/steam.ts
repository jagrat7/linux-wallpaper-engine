import * as fs from 'node:fs'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import { isSteamProject } from '@wallpaperx/contracts/utils/wallpaper-key'
import type { MutationResult, Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { invalidationService } from '../../invalidation'
import { remoteService } from '../../remotes/remote'
import type { IProvider } from '../provider.interface'
import { CHANGE_DEBOUNCE_MS, noRemote } from '../provider.utils'
import {
  FOLDERS_MESSAGE,
  NO_LIBRARY_MESSAGE,
  PRESET_REMOVE_MESSAGE,
  PROJECT_REMOVE_MESSAGE,
  findWallpaperFolders,
  readWallpapers,
  steamLibraryRoots,
  type WallpaperFolder,
} from './steam.utils'

/**
 * The wallpapers Steam Workshop downloaded, the presets Wallpaper Engine ships,
 * and the scene projects its editor and the Create page save, in every Steam
 * library on this machine. See docs/adr/0001-one-provider-interface.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches the folders it read: when one changes, it drops the
 * remembered scan and announces `wallpaper.getWallpapers`.
 */
export class SteamProvider implements IProvider {
  readonly descriptor = providerDescriptor('steam')

  private remembered: { wallpapers: Wallpaper[]; at: number } | null = null
  // The scan in progress, shared by every caller until it settles
  private scan: Promise<Wallpaper[]> | null = null
  // The folders the last scan read; null before the first scan
  private folders: WallpaperFolder[] | null = null
  private watchers: fs.FSWatcher[] = []
  private changeTimer: ReturnType<typeof setTimeout> | undefined

  /** `roots` finds the Steam libraries to read; tests pass their own. */
  constructor(private readonly roots: () => Promise<string[]> = steamLibraryRoots) {}

  /** From the last scan; ready before the first, which has not looked yet. */
  status(): ProviderStatus {
    return this.folders?.length === 0
      ? { state: 'unavailable', message: NO_LIBRARY_MESSAGE }
      : { state: 'ready' }
  }

  /**
   * The remembered scan, or a new one when there is none, it is older than
   * `CACHE_TTL`, or `fresh` is set. A fresh read drops the scan in progress, and
   * later callers share the new one.
   */
  query(options: { fresh?: boolean } = {}): Promise<Wallpaper[]> {
    if (options.fresh) this.forget()
    if (this.scan) return this.scan
    if (this.remembered && Date.now() - this.remembered.at <= CACHE_TTL) {
      return Promise.resolve(this.remembered.wallpapers)
    }

    const scan = this.read()
      .then((wallpapers) => {
        // A scan forgotten while it ran still answers its callers, but isn't remembered
        if (this.scan === scan) this.remembered = { wallpapers, at: Date.now() }
        return wallpapers
      })
      .finally(() => {
        if (this.scan === scan) this.scan = null
      })
    this.scan = scan
    return scan
  }

  /**
   * Unsubscribes through the Steam remote (ADR 0004). Steam then deletes the
   * folder and the watcher sees it go. A preset or saved project has no Workshop
   * item, so it is refused without asking Steam. Steam finds its own folders, so
   * folder actions are refused.
   */
  async mutate(action: { kind: 'remove'; id: string } | FolderAction): Promise<MutationResult> {
    if (action.kind !== 'remove') return { success: false, error: FOLDERS_MESSAGE }
    const wallpaper = (await this.query()).find(({ id }) => id === action.id)
    if (wallpaper && !wallpaper.workshopId) {
      const error = isSteamProject(wallpaper.path) ? PROJECT_REMOVE_MESSAGE : PRESET_REMOVE_MESSAGE
      return { success: false, error }
    }

    const remote = remoteService.remoteFor('steam')
    return remote ? remote.mutate({ kind: 'remove', id: action.id }) : noRemote('steam')
  }

  /** Scan every library, then watch the folders it found. */
  private async read(): Promise<Wallpaper[]> {
    const folders = await findWallpaperFolders(await this.roots())
    const wallpapers = await readWallpapers(folders)
    this.folders = folders
    this.watch(folders)
    return wallpapers
  }

  /** Drop the remembered scan and the one in progress; the next query scans again. */
  private forget(): void {
    this.remembered = null
    this.scan = null
  }

  /** Watch the folders the last scan read, and only those. */
  private watch(folders: WallpaperFolder[]): void {
    for (const watcher of this.watchers) watcher.close()
    this.watchers = []
    for (const folder of folders) {
      try {
        const watcher = fs.watch(folder.path, { recursive: false }, () => this.changed())
        watcher.on('error', () => watcher.close())
        this.watchers.push(watcher)
      } catch {
        /* the folder may have gone since the scan */
      }
    }
  }

  /** Once the folders are quiet, drop the scan and announce `wallpaper.getWallpapers`. */
  private changed(): void {
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => {
      this.forget()
      invalidationService.emit('wallpaper.getWallpapers')
    }, CHANGE_DEBOUNCE_MS)
  }
}

export const steamProvider = new SteamProvider()
