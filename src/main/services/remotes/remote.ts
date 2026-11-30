import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { IRemote } from './remote.interface'
import { gitRemote } from './git/git'
import { steamRemote } from './steam/steam'
import { wallhavenRemote } from './wallhaven/wallhaven'

export type { IRemote } from './remote.interface'
export { isRemoteUnavailableError, RemoteUnavailableError } from './remote.utils'
export { gitRemote } from './git/git'
export { steamRemote } from './steam/steam'
export { wallhavenRemote } from './wallhaven/wallhaven'

/** Every remote. A static list, like providers and renderers; there is no registry service. */
export const REMOTES: readonly IRemote[] = [steamRemote, wallhavenRemote, gitRemote]

/** The remote for `id`, or undefined when this version does not have one. */
export const remoteFor = (id: RemoteId): IRemote | undefined =>
  REMOTES.find((remote) => remote.id === id)

/** Stops background timers held by remotes. Called when the app quits. */
export function disposeRemotes(): void {
  steamRemote.dispose()
  wallhavenRemote.dispose()
  gitRemote.dispose()
}
