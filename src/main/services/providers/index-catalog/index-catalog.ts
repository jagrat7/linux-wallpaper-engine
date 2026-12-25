import * as fs from 'node:fs'
import { Effect } from 'effect'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import type { IndexCatalogId } from '@wallpaperx/contracts/index-catalog'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderDescriptor,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import type { RemoteAction } from '@wallpaperx/contracts/remote'
import type { MutationResult, Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { downloadFolder } from '../../../utils/downloads'
import type { IProvider } from '../provider.interface'
import { CHANGE_DEBOUNCE_MS } from '../provider.utils'
import { readCatalogDownloads } from './index-catalog.utils'

/**
 * The images an index catalog's remote downloaded, such as dharmx's, read from
 * the folder the app manages for it (`downloads/<id>` in the app's data
 * folder). A wallpaper's id is its path in the catalog, such as
 * `anime/foo.jpg`, the same id the remote uses. Each catalog is a subclass that
 * names its id and remote, so it is a service of its own. See docs/adr/0001-one-provider-interface.md and
 * docs/adr/0012-index-catalogs-are-searched-in-the-app.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches every folder it read: when a download lands or a
 * file goes, it drops the remembered scan and announces `wallpaper.getWallpapers`.
 */
export class IndexCatalogProvider implements IProvider {
  readonly descriptor: ProviderDescriptor

  private remembered: { wallpapers: Wallpaper[]; at: number } | null = null
  // The scan in progress, shared by every caller until it settles
  private scan: Promise<Wallpaper[]> | null = null
  // Why the last scan could not make the folder; null when it could
  private problem: string | null = null
  private watchers: fs.FSWatcher[] = []
  private changeTimer: ReturnType<typeof setTimeout> | undefined

  /**
   * `remote` deletes downloads, `announce` tells the UI the library changed, and
   * `folder` is where downloads land; tests pass their own.
   */
  constructor(
    private readonly id: IndexCatalogId,
    private readonly remote: { mutate(action: RemoteAction): Effect.Effect<MutationResult> },
    private readonly announce: () => void,
    private readonly folder: () => Promise<string> = () => downloadFolder(id),
  ) {
    this.descriptor = providerDescriptor(id)
  }

  /** Ready, unless the last scan could not make the download folder. */
  status(): ProviderStatus {
    return this.problem ? { state: 'unavailable', message: this.problem } : { state: 'ready' }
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
   * `remove` deletes the download through the catalog's remote (ADR 0004); the
   * watcher sees it go. Folder actions are refused: the app manages the folder.
   */
  async mutate(action: { kind: 'remove'; id: string } | FolderAction): Promise<MutationResult> {
    if (action.kind !== 'remove') {
      return {
        success: false,
        error: `${this.descriptor.label} downloads into a folder the app manages; none can be added or removed`,
      }
    }
    return Effect.runPromise(this.remote.mutate({ kind: 'remove', id: action.id }))
  }

  /** Make the folder when it is not there yet, so it can be watched, then read it. */
  private async read(): Promise<Wallpaper[]> {
    let folder: string
    try {
      folder = await this.folder()
      await fs.promises.mkdir(folder, { recursive: true })
      this.problem = null
    } catch (error) {
      this.problem = `Cannot make the download folder: ${
        error instanceof Error ? error.message : String(error)
      }`
      return []
    }
    const { wallpapers, read } = await readCatalogDownloads(folder, this.id, this.descriptor.label)
    this.watch(read)
    return wallpapers
  }

  /** Drop the remembered scan and the one in progress; the next query scans again. */
  private forget(): void {
    this.remembered = null
    this.scan = null
  }

  /**
   * Watch each of `folders` on its own, not recursively: on Linux Node's
   * recursive watch throws past the watcher's `error` handler when the folder
   * is swapped for a file. A change rescans, which watches a new folder, and
   * makes the download folder again when it went.
   */
  private watch(folders: string[]): void {
    for (const watcher of this.watchers) watcher.close()
    this.watchers = []
    for (const folder of folders) {
      try {
        const watcher = fs.watch(folder, () => this.changed())
        watcher.on('error', () => watcher.close())
        this.watchers.push(watcher)
      } catch {
        /* the folder may have gone since the scan */
      }
    }
  }

  /** Once the folder is quiet, drop the scan and announce `wallpaper.getWallpapers`. */
  private changed(): void {
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => {
      this.forget()
      this.announce()
    }, CHANGE_DEBOUNCE_MS)
  }
}
