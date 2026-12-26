import { Effect, Stream } from 'effect'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { ProviderRejected, type IProvider } from '../provider.interface'
import { makeLibraryScan, type LibraryScan } from '../provider.utils'
import {
  FOLDERS_MESSAGE,
  REMOVE_MESSAGE,
  movedSince,
  readThemes,
  type ThemeScan,
} from './theme.utils'

/**
 * The images every theme of the desktop comes with, not only the current one's,
 * so a playlist can hold any of them and a theme switch changes nothing on disk.
 * Where they are comes from the theme source (utils/theme-source.ts): Omarchy's,
 * or the one the user wrote. A wallpaper's id is `<theme>/<file name>`, such as
 * `everforest/1-tree-tops.webp`, which says whose it is. See
 * docs/adr/0016-every-playlist-is-smart.md.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches the folders it read, and the one the user's source
 * is in: when one changes, it drops the remembered scan and announces
 * `wallpaper.getWallpapers`.
 */
export class ThemeProvider implements IProvider {
  readonly descriptor = providerDescriptor('theme')

  /**
   * `themeChanges` runs when the desktop's theme or its source changed, which
   * brings other wallpapers when the source names them for one theme only,
   * `saved` is the library as last saved, where a theme the source no longer names
   * is still found, and `announce` tells the UI the library changed. Its watches
   * close with the scope it is made in.
   */
  static readonly make = (deps: {
    themeChanges: Stream.Stream<unknown>
    saved: Effect.Effect<Wallpaper[]>
    announce: () => void
  }) =>
    Effect.gen(function* () {
      const library = yield* makeLibraryScan(readThemes(deps.saved), deps.announce)
      yield* deps.themeChanges.pipe(
        Stream.runForEach(() =>
          Effect.gen(function* () {
            const scan = library.found()
            if (scan && (yield* movedSince(scan))) yield* library.changed
          }),
        ),
        Effect.forkScoped,
      )
      return new ThemeProvider(library)
    })

  private constructor(private readonly library: LibraryScan<ThemeScan, never>) {}

  /** Unavailable when the last scan found no source, or one it cannot read; ready before the first. */
  status(): ProviderStatus {
    const problem = this.library.found()?.problem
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

  /** Refused: the files belong to the desktop's themes, and the source names their folders. */
  mutate(action: { kind: 'remove'; id: string } | FolderAction) {
    return Effect.fail(
      new ProviderRejected({
        message: action.kind === 'remove' ? REMOVE_MESSAGE : FOLDERS_MESSAGE,
      }),
    )
  }
}
