import { Effect, Layer, Schema } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientResponse } from 'effect/http'
import { app } from 'electron'
import { AppInfoRpcs } from '../../../shared/rpc/app'
import { GITHUB_REPO, type UpdateCheck } from '@wallpaperx/contracts/app'
import { UpdaterService } from '../../services/updater'
import { isNewerVersion, stripVersionPrefix } from '../../utils/version'

const GithubRelease = Schema.Struct({ tag_name: Schema.String, html_url: Schema.String })

const releaseUrl = (version: string) => `https://github.com/${GITHUB_REPO}/releases/tag/v${version}`

export const AppInfoHandlers = AppInfoRpcs.toLayer(
  Effect.gen(function* () {
    const updater = yield* UpdaterService
    const client = yield* HttpClient.HttpClient

    /** The latest GitHub release, for installs that update through their package manager. No update when GitHub can't say. */
    const checkGithubRelease = Effect.gen(function* () {
      const currentVersion = app.getVersion()
      const noUpdate: UpdateCheck = {
        currentVersion,
        hasUpdate: false,
        latestVersion: null,
        releaseUrl: null,
        canAutoUpdate: false,
      }
      return yield* client
        .get(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
          headers: { 'User-Agent': 'linux-wallpaper-engine' },
        })
        .pipe(
          // GitHub gets no trace headers, as before Effect sent them
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(GithubRelease)),
          Effect.map((release): UpdateCheck => {
            const latestVersion = stripVersionPrefix(release.tag_name)
            return {
              currentVersion,
              hasUpdate: isNewerVersion(latestVersion, currentVersion),
              latestVersion,
              releaseUrl: release.html_url,
              canAutoUpdate: false,
            }
          }),
          Effect.orElseSucceed(() => noUpdate),
        )
    })

    // The AppImage asks its update feed, so it only offers what it can install
    const checkUpdate: Effect.Effect<UpdateCheck> = Effect.suspend(() =>
      updater.canAutoUpdate
        ? updater.check.pipe(
            Effect.map(({ latestVersion, hasUpdate }): UpdateCheck => ({
              currentVersion: app.getVersion(),
              hasUpdate,
              latestVersion,
              releaseUrl: releaseUrl(latestVersion),
              canAutoUpdate: true,
            })),
            Effect.catch((error) =>
              Effect.logError(
                'AppImage update check failed, falling back to GitHub releases:',
                error,
              ).pipe(Effect.andThen(checkGithubRelease)),
            ),
          )
        : checkGithubRelease,
    )

    return {
      'app.checkUpdate': () => checkUpdate,
      'app.updateStatus': () => Effect.sync(() => updater.getStatus()),
      // Answers at once; the download reports through `app.updateStatus`
      'app.downloadUpdate': () => Effect.asVoid(Effect.forkDetach(updater.download)),
      'app.installUpdate': () => Effect.sync(() => updater.install()),
    }
  }),
).pipe(Layer.provide(FetchHttpClient.layer))
