import { Data } from 'effect'

/** The update feed, the `latest-linux.yml` of the latest GitHub release, could not be read. */
export class UpdateCheckError extends Data.TaggedError('UpdateCheckError')<{
  readonly message: string
  readonly cause: unknown
}> {}

/** The new AppImage could not be downloaded. */
export class UpdateDownloadError extends Data.TaggedError('UpdateDownloadError')<{
  readonly message: string
  readonly cause: unknown
}> {}
