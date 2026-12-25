import * as fs from 'node:fs/promises'
import { Effect } from 'effect'
import {
  providerDescriptor,
  type FolderAction,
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
import { readDownloads, FOLDERS_MESSAGE } from './wallhaven.utils'

/**
 * The images the Wallhaven remote downloaded, read from the folder the app
 * manages for it (`downloads/wallhaven` in the app's data folder). See
 * docs/adr/0001-one-provider-interface.md and docs/adr/0004-remote-is-its-own-driver.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches the folder: when a download lands or a file goes,
 * it drops the remembered scan and announces `wallpaper.getWallpapers`.
 */
export class WallhavenProvider implements IProvider {
  readonly descriptor = providerDescriptor('wallhaven')

  /**
   * `remote` is the Wallhaven remote that deletes downloads, and `announce`
   * tells the UI the library changed. Its watch closes with the scope it is made in.
   */
  static readonly make = (remote: RemoteOf, announce: () => void) =>
    Effect.map(
      // Make the folder when it is not there yet, so it can be watched, then read it
      makeLibraryScan<string | null, never>(
        Effect.gen(function* () {
          const folder = yield* Effect.promise(() => downloadFolder('wallhaven'))
          return yield* Effect.tryPromise({
            try: () => fs.mkdir(folder, { recursive: true }),
            catch: toError,
          }).pipe(
            Effect.andThen(Effect.promise(() => readDownloads(folder))),
            Effect.map((wallpapers) => ({ wallpapers, folders: [folder], found: null })),
            Effect.catch((error) =>
              Effect.succeed({
                wallpapers: [],
                folders: [],
                found: `Cannot make the download folder ${folder}: ${error.message}`,
              }),
            ),
          )
        }),
        announce,
      ),
      (library) => new WallhavenProvider(remote, library),
    )

  private constructor(
    private readonly remote: RemoteOf,
    // Why the last scan could not make the folder; null when it could
    private readonly library: LibraryScan<string | null, never>,
  ) {}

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
   * Deletes the download through the Wallhaven remote (ADR 0004); the watcher
   * sees it go. The app manages the folder, so folder actions are refused.
   */
  mutate(action: { kind: 'remove'; id: string } | FolderAction) {
    return action.kind === 'remove'
      ? removeThroughRemote('wallhaven', this.remote, action.id)
      : Effect.fail(new ProviderRejected({ message: FOLDERS_MESSAGE }))
  }
}
