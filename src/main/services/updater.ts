import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { Context, Effect, Layer } from 'effect'
import type { UpdateDownloadStatus } from '@wallpaperx/contracts/app'
import { fromPromise } from '../utils/effect'
import { InvalidationService } from './invalidation'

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

    /** Reads the latest release from the update feed without downloading it: its version and whether it is newer than the running one. */
    readonly check: Effect.Effect<{ latestVersion: string; hasUpdate: boolean }, Error>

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
     * running and the status becomes `failed`.
     */
    install(): void
  }
>()('wallpaperx/UpdaterService') {
  static readonly layer = Layer.effect(
    UpdaterService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      let status: UpdateDownloadStatus = { state: 'idle', version: null }
      // The version the last check found; download fetches that release
      let latestVersion: string | null = null

      const setStatus = (next: UpdateDownloadStatus): void => {
        status = next
        invalidation.emit('app.updateStatus')
      }

      const check = async (): Promise<{ latestVersion: string; hasUpdate: boolean }> => {
        autoUpdater.autoDownload = false
        // Full releases only, even when this build is a pre-release, which electron-updater
        // would otherwise move onto a pre-release feed the Release workflow doesn't publish
        autoUpdater.allowPrerelease = false
        const result = await autoUpdater.checkForUpdates()
        const found = result?.updateInfo.version ?? app.getVersion()
        latestVersion = found
        // electron-updater compares full semver, so 0.5.0 counts as newer than 0.5.0-beta.1
        return { latestVersion: found, hasUpdate: Boolean(result?.isUpdateAvailable) }
      }

      // The install could not replace the file: this app keeps running
      const onInstallError = (error: Error) => {
        console.error('AppImage update install failed:', error)
        app.requestSingleInstanceLock()
        setStatus({ state: 'failed', version: latestVersion })
      }

      const service = UpdaterService.of({
        get canAutoUpdate() {
          return app.isPackaged && Boolean(process.env.APPIMAGE)
        },

        check: fromPromise(check),

        getStatus: () => status,

        download: Effect.promise(async () => {
          if (!service.canAutoUpdate) return
          if (status.state === 'downloading' || status.state === 'ready') return

          try {
            if (!latestVersion) await check()
            setStatus({ state: 'downloading', version: latestVersion })
            await autoUpdater.downloadUpdate()
            setStatus({ state: 'ready', version: latestVersion })
          } catch (error) {
            console.error('AppImage update download failed:', error)
            setStatus({ state: 'failed', version: latestVersion })
          }
        }),

        install: () => {
          if (status.state !== 'ready') return
          // The new AppImage starts before this one exits; without the lock it can take over
          app.releaseSingleInstanceLock()
          autoUpdater.once('error', onInstallError)
          autoUpdater.quitAndInstall()
          autoUpdater.off('error', onInstallError)
        },
      })
      return service
    }),
  )
}
