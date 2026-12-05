import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { IRemote } from './remote.interface'
import { steamRemote } from './steam/steam'

export type { IRemote } from './remote.interface'
export { isRemoteUnavailableError, RemoteUnavailableError } from './remote.utils'
export { initSteamworksClient, steamRemote } from './steam/steam'

/** Every remote. A static list, like providers and renderers; there is no registry service. */
export const REMOTES: readonly IRemote[] = [steamRemote]

/** The remote for `id`, or undefined when this version does not have one. */
export const remoteFor = (id: RemoteId): IRemote | undefined =>
  REMOTES.find((remote) => remote.id === id)

/** Stops background timers held by remotes. Called when the app quits. */
export function disposeRemotes(): void {
  steamRemote.dispose()
}
