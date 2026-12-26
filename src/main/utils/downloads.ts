import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Data, Effect, Stream } from 'effect'
import { REMOTE_DOWNLOADS_FOLDER, type RemoteId } from '@wallpaperx/contracts/remote'

/**
 * The folder the app manages for `remote`'s downloads, such as
 * `~/.config/Linux Wallpaper Engine/downloads/wallhaven`. The remote writes it
 * and the provider with the same id reads it. Electron loads on first use, so
 * modules that read the library load without it.
 */
export const downloadFolder = async (remote: RemoteId): Promise<string> =>
  path.join((await import('electron')).app.getPath('userData'), REMOTE_DOWNLOADS_FOLDER, remote)

/** A download that failed for a reason of its own: the server refused or stopped sending the file, or it could not be written. */
export class DownloadFailed extends Data.TaggedError('DownloadFailed')<{
  readonly message: string
}> {}

/** `error`'s message, for an error that is not one of the app's own. */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Writes `body` into `file`, calling `onChunk` with each part's size once it is
 * written. The file is closed however the stream ends, interrupted included.
 */
export const writeStream = <E>(
  body: Stream.Stream<Uint8Array, E>,
  file: string,
  onChunk: (bytes: number) => Effect.Effect<void>,
): Effect.Effect<void, E | DownloadFailed> =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => fs.open(file, 'w'),
          catch: (error) => new DownloadFailed({ message: messageOf(error) }),
        }),
        (opened) => Effect.promise(() => opened.close()),
      )
      yield* Stream.runForEach(body, (chunk) =>
        Effect.tryPromise({
          try: () => handle.write(chunk),
          catch: (error) => new DownloadFailed({ message: messageOf(error) }),
        }).pipe(Effect.andThen(onChunk(chunk.byteLength))),
      )
    }),
  )

/** Runs `run` on the file system, failing with `DownloadFailed` and its message. */
export const onDisk = <A>(run: () => Promise<A>): Effect.Effect<A, DownloadFailed> =>
  Effect.tryPromise({
    try: run,
    catch: (error) => new DownloadFailed({ message: messageOf(error) }),
  })
