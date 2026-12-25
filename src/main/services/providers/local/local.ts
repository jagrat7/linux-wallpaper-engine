import { Effect } from 'effect'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { ProviderRejected, type IProvider } from '../provider.interface'
import { makeLibraryScan, type LibraryScan } from '../provider.utils'
import type { FolderList } from './local.types'
import {
  folderToAdd,
  normalizeFolder,
  readFolders,
  NO_FOLDERS_MESSAGE,
  NOT_IN_LIBRARY_MESSAGE,
  moveToTrash,
} from './local.utils'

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

  /**
   * `folders` holds the folder list, `announce` tells the UI the library changed,
   * and `trash` moves a file to the trash. Its watches close with the scope it is made in.
   */
  static readonly make = (
    folders: FolderList,
    announce: () => void,
    trash: (file: string) => Promise<void> = moveToTrash,
  ) =>
    Effect.map(
      // Scan every folder in the list, then watch every folder it read
      makeLibraryScan<string[], never>(
        Effect.suspend(() => Effect.promise(() => readFolders(folders.read()))).pipe(
          Effect.map(({ wallpapers, missing, read }) => ({
            wallpapers,
            folders: read,
            found: missing,
          })),
        ),
        announce,
      ),
      (library) => new LocalProvider(folders, trash, library),
    )

  private constructor(
    private readonly folders: FolderList,
    private readonly trash: (file: string) => Promise<void>,
    // The folders the last scan could not read
    private readonly library: LibraryScan<string[], never>,
  ) {}

  /**
   * Unavailable with no folders, or when the last scan could read none of them.
   * Ready otherwise, naming any folder it could not read.
   */
  status(): ProviderStatus {
    const folders = this.folders.read()
    if (folders.length === 0) return { state: 'unavailable', message: NO_FOLDERS_MESSAGE }
    const missing = (this.library.found() ?? []).filter((folder) => folders.includes(folder))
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
  query(options?: { fresh?: boolean }) {
    return this.library.query(options)
  }

  /**
   * - `remove`: moves the image to the trash, so it can be brought back. Only an
   *   image the scan found is touched.
   * - `add-folder`: adds a folder, or the folder a file is in. Adding one already
   *   in the list succeeds and changes nothing.
   * - `remove-folder`: stops reading a folder. Its files stay where they are.
   */
  mutate(
    action: { kind: 'remove'; id: string } | FolderAction,
  ): Effect.Effect<MutationResult, ProviderRejected> {
    const { folders, trash, library } = this
    const done = { success: true }
    return Effect.gen(function* () {
      if (action.kind === 'remove') {
        const { id } = action
        if (!(yield* library.query()).some((wallpaper) => wallpaper.id === id)) {
          return yield* new ProviderRejected({ message: NOT_IN_LIBRARY_MESSAGE })
        }
        yield* Effect.tryPromise({
          try: () => trash(id),
          catch: (error) =>
            new ProviderRejected({
              message: error instanceof Error ? error.message : `Could not move ${id} to the trash`,
            }),
        })
      } else if (action.kind === 'add-folder') {
        const target = yield* Effect.promise(() => folderToAdd(action.path))
        if ('error' in target) return yield* new ProviderRejected({ message: target.error })
        const list = folders.read()
        if (list.includes(target.folder)) return done
        folders.write([...list, target.folder])
      } else {
        const folder = normalizeFolder(action.path)
        const list = folders.read()
        if (!list.includes(folder)) {
          return yield* new ProviderRejected({
            message: `${folder} is not one of the local folders`,
          })
        }
        folders.write(list.filter((kept) => kept !== folder))
      }
      yield* library.changed
      return done
    })
  }
}
