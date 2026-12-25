import * as fs from 'node:fs/promises'
import { Effect } from 'effect'
import type { IndexCatalogId } from '@wallpaperx/contracts/index-catalog'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderDescriptor,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import { downloadFolder } from '../../../utils/downloads'
import { toError } from '../../../utils/effect'
import { ProviderRejected, type IProvider } from '../provider.interface'
import {
  makeLibraryScan,
  removeThroughRemote,
  type LibraryScan,
  type RemoteOf,
} from '../provider.utils'
import { readCatalogDownloads } from './index-catalog.utils'

/**
 * The images an index catalog's remote downloaded, such as dharmx's, read from
 * the folder the app manages for it (`downloads/<id>` in the app's data
 * folder). A wallpaper's id is its path in the catalog, such as
 * `anime/foo.jpg`, the same id the remote uses. There is one per catalog, each
 * named by its id. See docs/adr/0001-one-provider-interface.md and
 * docs/adr/0012-index-catalogs-are-searched-in-the-app.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches every folder it read: when a download lands or a
 * file goes, it drops the remembered scan and announces `wallpaper.getWallpapers`.
 */
export class IndexCatalogProvider implements IProvider {
  /**
   * The provider of catalog `id`: `remote` deletes downloads, and `announce`
   * tells the UI the library changed. Its watches close with the scope it is
   * made in. A scan makes the download folder when it went, so it can be watched.
   */
  static readonly make = (id: IndexCatalogId, remote: RemoteOf, announce: () => void) =>
    Effect.map(
      makeLibraryScan<string | null, never>(
        Effect.tryPromise({
          try: async () => {
            const folder = await downloadFolder(id)
            await fs.mkdir(folder, { recursive: true })
            return folder
          },
          catch: toError,
        }).pipe(
          Effect.flatMap((folder) =>
            Effect.promise(() => readCatalogDownloads(folder, id, providerDescriptor(id).label)),
          ),
          Effect.map(({ wallpapers, read }) => ({ wallpapers, folders: read, found: null })),
          Effect.catch((error) =>
            Effect.succeed({
              wallpapers: [],
              folders: [],
              found: `Cannot make the download folder: ${error.message}`,
            }),
          ),
        ),
        announce,
      ),
      (library) => new IndexCatalogProvider(id, remote, library),
    )

  readonly descriptor: ProviderDescriptor

  private constructor(
    private readonly id: IndexCatalogId,
    private readonly remote: RemoteOf,
    // Why the last scan could not make the folder; null when it could
    private readonly library: LibraryScan<string | null, never>,
  ) {
    this.descriptor = providerDescriptor(id)
  }

  /** Ready, unless the last scan could not make the download folder. */
  status(): ProviderStatus {
    const problem = this.library.found()
    return problem ? { state: 'unavailable', message: problem } : { state: 'ready' }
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
   * `remove` deletes the download through the catalog's remote (ADR 0004); the
   * watcher sees it go. Folder actions are refused: the app manages the folder.
   */
  mutate(action: { kind: 'remove'; id: string } | FolderAction) {
    return action.kind === 'remove'
      ? removeThroughRemote(this.id, this.remote, action.id)
      : Effect.fail(
          new ProviderRejected({
            message: `${this.descriptor.label} downloads into a folder the app manages; none can be added or removed`,
          }),
        )
  }
}
