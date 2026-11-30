import * as fs from 'node:fs'
import { CACHE_TTL } from '../../../../shared/contracts/app'
import type { ProviderStatus } from '../../../../shared/contracts/provider'
import type { Wallpaper } from '../../../../shared/contracts/wallpaper'
import { invalidationService } from '../../invalidation'
import type { MutationResult } from '../../wallpaper/wallpaper'
import { workshopService } from '../../workshop/workshop'
import type { IProvider } from '../provider.interface'
import {
  findWallpaperFolders,
  readWallpapers,
  steamLibraryRoots,
  type WallpaperFolder,
} from './steam.utils'

// How long the folders may stay quiet before a change counts as finished
const CHANGE_DEBOUNCE_MS = 500

const NO_LIBRARY_MESSAGE = 'No Steam library with Wallpaper Engine wallpapers was found'
const PRESET_REMOVE_MESSAGE = 'Presets that ship with Wallpaper Engine cannot be removed'

/**
 * The wallpapers Steam Workshop downloaded, and the presets Wallpaper Engine
 * ships, in every Steam library on this machine. See docs/adr/0001-one-provider-interface.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches the folders it read: when one changes, it drops the
 * remembered scan and announces `wallpaper.getWallpapers`.
 */
export class SteamProvider implements IProvider {
  readonly descriptor = { id: 'steam', label: 'Steam Workshop', hasRemote: true } as const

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
   * Unsubscribes through the workshop service, which becomes the Steam remote
   * (ADR 0004). Steam then deletes the folder and the watcher sees it go.
   * A preset in the library has no Workshop item, so it is refused without asking Steam.
   */
  async mutate(action: { kind: 'remove'; id: string }): Promise<MutationResult> {
    const wallpaper = (await this.query()).find(({ id }) => id === action.id)
    if (wallpaper && !wallpaper.workshopId) return { success: false, error: PRESET_REMOVE_MESSAGE }

    const unsubscribed = await workshopService.unsubscribe(action.id)
    return unsubscribed
      ? { success: true }
      : { success: false, error: 'Steam could not unsubscribe from this wallpaper' }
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
