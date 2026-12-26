import { Effect } from 'effect'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import { isSteamProject } from '@wallpaperx/contracts/utils/wallpaper-key'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { ProviderRejected, type IProvider } from '../provider.interface'
import {
  makeLibraryScan,
  removeThroughRemote,
  type LibraryScan,
  type RemoteOf,
} from '../provider.utils'
import {
  FOLDERS_MESSAGE,
  NO_LIBRARY_MESSAGE,
  PRESET_REMOVE_MESSAGE,
  PROJECT_REMOVE_MESSAGE,
  findWallpaperFolders,
  readWallpapers,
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

  /**
   * `roots` finds the Steam libraries to read, `saved` is the library as last
   * saved, so a scan only measures what changed since, `remote` is the Steam
   * remote that unsubscribes, and `announce` tells the UI the library changed.
   * Its watches close with the scope it is made in.
   */
  static readonly make = (deps: {
    roots: Effect.Effect<string[], Error>
    saved: Effect.Effect<Wallpaper[]>
    remote: RemoteOf
    announce: () => void
  }) =>
    Effect.map(
      // Scan every library, then watch the folders it found
      makeLibraryScan(
        Effect.gen(function* () {
          const folders = yield* findWallpaperFolders(yield* deps.roots)
          const wallpapers = yield* readWallpapers(folders, yield* deps.saved)
          return { wallpapers, folders: folders.map((folder) => folder.path), found: folders }
        }),
        deps.announce,
      ),
      (library) => new SteamProvider(deps.remote, library),
    )

  private constructor(
    private readonly remote: RemoteOf,
    // The folders the last scan read
    private readonly library: LibraryScan<WallpaperFolder[], Error>,
  ) {}

  /** From the last scan; ready before the first, which has not looked yet. */
  status(): ProviderStatus {
    return this.library.found()?.length === 0
      ? { state: 'unavailable', message: NO_LIBRARY_MESSAGE }
      : { state: 'ready' }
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
   * Unsubscribes through the Steam remote (ADR 0004). Steam then deletes the
   * folder and the watcher sees it go. A preset or saved project has no Workshop
   * item, so it is refused without asking Steam. Steam finds its own folders, so
   * folder actions are refused.
   */
  mutate(action: { kind: 'remove'; id: string } | FolderAction) {
    const { remote, library } = this
    return Effect.gen(function* () {
      if (action.kind !== 'remove') {
        return yield* new ProviderRejected({ message: FOLDERS_MESSAGE })
      }
      const wallpaper = (yield* Effect.orDie(library.query())).find(({ id }) => id === action.id)
      if (wallpaper && !wallpaper.workshopId) {
        return yield* new ProviderRejected({
          message: isSteamProject(wallpaper.path) ? PROJECT_REMOVE_MESSAGE : PRESET_REMOVE_MESSAGE,
        })
      }
      return yield* removeThroughRemote('steam', remote, action.id)
    })
  }
}
