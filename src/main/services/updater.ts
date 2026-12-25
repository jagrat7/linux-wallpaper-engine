import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { Context, Effect, Layer, Option } from 'effect'
import type { UpdateDownloadStatus } from '@wallpaperx/contracts/app'
import { appImageFile } from '../utils/config'
import { InvalidationService } from './invalidation'
import { UpdateCheckError, UpdateDownloadError } from './updater.errors'

/**
 * Updates the AppImage in place with electron-updater, from the `latest-linux.yml`
 * the Release workflow attaches to each GitHub release. deb, rpm, AUR and Nix installs
 * update through their package manager, so this service only serves the AppImage.
 */
export class UpdaterService extends Context.Service<
  UpdaterService,
  {
    /**
     * Whether this install can replace itself: only a packaged AppImage, which the
     * AppImage runtime marks by setting APPIMAGE to the .AppImage file's path.
     */
    readonly canAutoUpdate: boolean

    /**
     * Reads the latest release from the update feed without downloading it: its version
     * and whether it is newer than the running one. Fails when the feed can't be read.
     */
    readonly check: Effect.Effect<{ latestVersion: string; hasUpdate: boolean }, UpdateCheckError>

    /** Where the download stands; the renderer refetches it on `app.updateStatus`. */
    getStatus(): UpdateDownloadStatus

    /**
     * Downloads the latest release. Progress is reported through getStatus() and
     * the `app.updateStatus` invalidation; a failure is logged and becomes the `failed` status.
     */
    readonly download: Effect.Effect<void>

    /**
     * Quits, replaces the .AppImage file with the downloaded one, and starts it. If the
     * file can't be replaced, such as in a folder the user can't write to, the app keeps
     * running, the failure is logged and the status becomes `failed`.
     */
    readonly install: Effect.Effect<void>
  }
>()('wallpaperx/UpdaterService') {
  static readonly layer = Layer.effect(
    UpdaterService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      const canAutoUpdate = app.isPackaged && Option.isSome(yield* appImageFile)
      let status: UpdateDownloadStatus = { state: 'idle', version: null }
      // The version the last check found; download fetches that release
      let latestVersion: string | null = null

      const setStatus = (next: UpdateDownloadStatus): void => {
        status = next
        invalidation.emit('app.updateStatus')
      }

      const check = Effect.gen(function* () {
        autoUpdater.autoDownload = false
        // Full releases only, even when this build is a pre-release, which electron-updater
        // would otherwise move onto a pre-release feed the Release workflow doesn't publish
        autoUpdater.allowPrerelease = false
        const result = yield* Effect.tryPromise({
          try: () => autoUpdater.checkForUpdates(),
          catch: (cause) =>
            new UpdateCheckError({ message: 'Reading the update feed failed', cause }),
        })
        const found = result?.updateInfo.version ?? app.getVersion()
        latestVersion = found
        // electron-updater compares full semver, so 0.5.0 counts as newer than 0.5.0-beta.1
        return { latestVersion: found, hasUpdate: Boolean(result?.isUpdateAvailable) }
      })

      const download = Effect.gen(function* () {
        if (!canAutoUpdate) return
        if (status.state === 'downloading' || status.state === 'ready') return
        if (!latestVersion) yield* check
        setStatus({ state: 'downloading', version: latestVersion })
        yield* Effect.tryPromise({
          try: () => autoUpdater.downloadUpdate(),
          catch: (cause) =>
            new UpdateDownloadError({ message: 'Downloading the update failed', cause }),
        })
        setStatus({ state: 'ready', version: latestVersion })
      }).pipe(
        Effect.catchTag(['UpdateCheckError', 'UpdateDownloadError'], (error) =>
          Effect.logError('AppImage update download failed:', error).pipe(
            Effect.andThen(
              Effect.sync(() => setStatus({ state: 'failed', version: latestVersion })),
            ),
          ),
        ),
      )

      const install = Effect.gen(function* () {
        if (status.state !== 'ready') return
        // The new AppImage starts before this one exits; without the lock it can take over.
        // electron-updater reports a file it can't replace as an `error` event, before
        // quitAndInstall returns; when it can, the app quits on the next tick
        app.releaseSingleInstanceLock()
        const failure = yield* Effect.sync(() => {
          let error: Error | undefined
          const onError = (reported: Error) => {
            error = reported
          }
          autoUpdater.once('error', onError)
          autoUpdater.quitAndInstall()
          autoUpdater.off('error', onError)
          return error
        })
        if (failure === undefined) return
        // The install could not replace the file: this app keeps running
        yield* Effect.logError('AppImage update install failed:', failure)
        app.requestSingleInstanceLock()
        setStatus({ state: 'failed', version: latestVersion })
      })

      return UpdaterService.of({
        canAutoUpdate,
        check,
        getStatus: () => status,
        download,
        install,
      })
    }),
  )
}
