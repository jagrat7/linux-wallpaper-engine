import { Effect, Schema } from 'effect'
import { app } from 'electron'
import { AppInfoRpcs } from '../../../shared/rpc/app'
import { GITHUB_REPO, type UpdateCheck } from '@wallpaperx/contracts/app'
import { UpdaterService } from '../../services/updater'
import { isNewerVersion, stripVersionPrefix } from '../../utils/version'

const decodeGithubRelease = Schema.decodeUnknownSync(
  Schema.Struct({ tag_name: Schema.String, html_url: Schema.String }),
)

const releaseUrl = (version: string) => `https://github.com/${GITHUB_REPO}/releases/tag/v${version}`

/** The latest GitHub release, for installs that update through their package manager */
const checkGithubRelease = async (): Promise<UpdateCheck> => {
  const currentVersion = app.getVersion()
  const noUpdate = {
    currentVersion,
    hasUpdate: false,
    latestVersion: null,
    releaseUrl: null,
    canAutoUpdate: false,
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { 'User-Agent': 'linux-wallpaper-engine' },
    })
    if (!res.ok) return noUpdate

    const release = decodeGithubRelease(await res.json())
    const latestVersion = stripVersionPrefix(release.tag_name)
    const hasUpdate = isNewerVersion(latestVersion, currentVersion)
    return {
      currentVersion,
      hasUpdate,
      latestVersion,
      releaseUrl: release.html_url,
      canAutoUpdate: false,
    }
  } catch {
    return noUpdate
  }
}

const checkUpdate = async (updater: UpdaterService['Service']): Promise<UpdateCheck> => {
  if (updater.canAutoUpdate) {
    // The AppImage asks its update feed, so it only offers what it can install
    try {
      const { latestVersion, hasUpdate } = await Effect.runPromise(updater.check)
      return {
        currentVersion: app.getVersion(),
        hasUpdate,
        latestVersion,
        releaseUrl: releaseUrl(latestVersion),
        canAutoUpdate: true,
      }
    } catch (error) {
      console.error('AppImage update check failed, falling back to GitHub releases:', error)
    }
  }
  return checkGithubRelease()
}

export const AppInfoHandlers = AppInfoRpcs.toLayer(
  Effect.gen(function* () {
    const updater = yield* UpdaterService
    return {
      'app.checkUpdate': () => Effect.promise(() => checkUpdate(updater)),
      'app.updateStatus': () => Effect.sync(() => updater.getStatus()),
      // Answers at once; the download reports through `app.updateStatus`
      'app.downloadUpdate': () => Effect.asVoid(Effect.forkDetach(updater.download)),
      'app.installUpdate': () => Effect.sync(() => updater.install()),
    }
  }),
)
