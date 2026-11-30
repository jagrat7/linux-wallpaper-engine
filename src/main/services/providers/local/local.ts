import * as fs from 'node:fs'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderStatus,
  type RepositoryAction,
} from '@wallpaperx/contracts/provider'
import type { MutationResult, Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { invalidationService } from '../../invalidation'
import { settingsService } from '../../settings'
import type { IProvider } from '../provider.interface'
import type { FolderList } from './local.types'
import { folderToAdd, normalizeFolder, readFolders } from './local.utils'

// How long the folders may stay quiet before a change counts as finished
const CHANGE_DEBOUNCE_MS = 500

const NO_FOLDERS_MESSAGE = 'No folders added yet'
const NOT_IN_LIBRARY_MESSAGE = 'This image is not in a folder the app reads'
const REPOSITORIES_MESSAGE = 'Local folders have no git repositories'

/** Moves `file` to the desktop's trash. Electron loads on first use, so modules that read the library load without it. */
const moveToTrash = async (file: string): Promise<void> =>
  (await import('electron')).shell.trashItem(file)

/** The `localFolders` setting. */
const settingsFolders: FolderList = {
  read: () => settingsService.getSetting('localFolders') ?? [],
  write: (folders) => settingsService.setSetting('localFolders', folders),
}

/**
 * The images in the folders the user added (the `localFolders` setting), read
 * where they are: nothing is copied. Folders below each one are read too. A
 * wallpaper's id is its file's absolute path, so it says which folder it came
 * from. See docs/adr/0011-local-folders-are-read-in-place.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches every folder it read: when one changes, or a
 * folder is added or removed, it drops the remembered scan and announces
 * `wallpaper.getWallpapers`.
 */
export class LocalProvider implements IProvider {
  readonly descriptor = providerDescriptor('local')

  private remembered: { wallpapers: Wallpaper[]; at: number } | null = null
  // The scan in progress, shared by every caller until it settles
  private scan: Promise<Wallpaper[]> | null = null
  // The folders the last scan could not read; null before the first scan
  private missing: string[] | null = null
  private watchers: fs.FSWatcher[] = []
  private changeTimer: ReturnType<typeof setTimeout> | undefined

  /** `folders` holds the folder list and `trash` moves a file to the trash; tests pass their own. */
  constructor(
    private readonly folders: FolderList = settingsFolders,
    private readonly trash: (file: string) => Promise<void> = moveToTrash,
  ) {}

  /**
   * Unavailable with no folders, or when the last scan could read none of them.
   * Ready otherwise, naming any folder it could not read.
   */
  status(): ProviderStatus {
    const folders = this.folders.read()
    if (folders.length === 0) return { state: 'unavailable', message: NO_FOLDERS_MESSAGE }
    const missing = (this.missing ?? []).filter((folder) => folders.includes(folder))
    if (missing.length === 0) return { state: 'ready' }
    const message = `Cannot read ${missing.join(', ')}`
    return missing.length === folders.length
      ? { state: 'unavailable', message }
      : { state: 'ready', message }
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
   * - `remove`: moves the image to the trash, so it can be brought back. Only an
   *   image the scan found is touched.
   * - `add-folder`: adds a folder, or the folder a file is in. Adding one already
   *   in the list succeeds and changes nothing.
   * - `remove-folder`: stops reading a folder. Its files stay where they are.
   *
   * Repository actions are refused.
   */
  async mutate(
    action: { kind: 'remove'; id: string } | FolderAction | RepositoryAction,
  ): Promise<MutationResult> {
    if (action.kind === 'remove') return this.removeImage(action.id)
    if (action.kind === 'add-folder') return this.addFolder(action.path)
    if (action.kind === 'remove-folder') return this.removeFolder(action.path)
    return { success: false, error: REPOSITORIES_MESSAGE }
  }

  private async removeImage(id: string): Promise<MutationResult> {
    if (!(await this.query()).some((wallpaper) => wallpaper.id === id)) {
      return { success: false, error: NOT_IN_LIBRARY_MESSAGE }
    }
    try {
      await this.trash(id)
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : `Could not move ${id} to the trash`,
      }
    }
    this.changedNow()
    return { success: true }
  }

  private async addFolder(input: string): Promise<MutationResult> {
    const target = await folderToAdd(input)
    if ('error' in target) return { success: false, error: target.error }
    const folders = this.folders.read()
    if (folders.includes(target.folder)) return { success: true }
    this.folders.write([...folders, target.folder])
    this.changedNow()
    return { success: true }
  }

  private removeFolder(input: string): MutationResult {
    const folder = normalizeFolder(input)
    const folders = this.folders.read()
    if (!folders.includes(folder)) {
      return { success: false, error: `${folder} is not one of the local folders` }
    }
    this.folders.write(folders.filter((kept) => kept !== folder))
    this.changedNow()
    return { success: true }
  }

  /** Scan every folder in the list, then watch every folder it read. */
  private async read(): Promise<Wallpaper[]> {
    const folders = this.folders.read()
    const { wallpapers, missing, read } = await readFolders(folders)
    this.missing = missing
    this.watch(read)
    return wallpapers
  }

  /** Drop the remembered scan and the one in progress; the next query scans again. */
  private forget(): void {
    this.remembered = null
    this.scan = null
  }

  /**
   * Watch each of `folders` on its own, not recursively: on Linux Node's recursive
   * watch also watches every file, and throws past the watcher's `error` handler
   * on a file the user cannot read. A change rescans, which watches a new folder.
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

  /** Once the folders are quiet, drop the scan and announce `wallpaper.getWallpapers`. */
  private changed(): void {
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => this.changedNow(), CHANGE_DEBOUNCE_MS)
  }

  /** Drop the scan and announce `wallpaper.getWallpapers` now, after a change the app made. */
  private changedNow(): void {
    clearTimeout(this.changeTimer)
    this.forget()
    invalidationService.emit('wallpaper.getWallpapers')
  }
}

export const localProvider = new LocalProvider()
