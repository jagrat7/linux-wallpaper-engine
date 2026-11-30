/**
 * Raised by a remote when its online catalog cannot be reached (for example,
 * Steam is not running or the network is down).
 */
export class RemoteUnavailableError extends Error {
  readonly _tag = 'RemoteUnavailableError'

  constructor(message: string) {
    super(message)
    this.name = 'RemoteUnavailableError'
  }
}

export const isRemoteUnavailableError = (error: unknown): error is RemoteUnavailableError =>
  error instanceof RemoteUnavailableError
