import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { IRemote } from './remote.interface'
import { bjarneoRemote } from './index-catalog/bjarneo/bjarneo'
import { dharmxRemote } from './index-catalog/dharmx/dharmx'
import { steamRemote } from './steam/steam'
import { wallhavenRemote } from './wallhaven/wallhaven'

export type { IRemote } from './remote.interface'
export { isRemoteUnavailableError, RemoteUnavailableError } from './remote.utils'
export { BjarneoRemote, bjarneoRemote } from './index-catalog/bjarneo/bjarneo'
export { DharmxRemote, dharmxRemote } from './index-catalog/dharmx/dharmx'
export { steamRemote } from './steam/steam'
export { wallhavenRemote } from './wallhaven/wallhaven'

/** Every remote. A static list, like providers and renderers; there is no registry service. */
export const REMOTES: readonly IRemote[] = [
  steamRemote,
  wallhavenRemote,
  dharmxRemote,
  bjarneoRemote,
]

/** The remote for `id`, or undefined when this version does not have one. */
export const remoteFor = (id: RemoteId): IRemote | undefined =>
  REMOTES.find((remote) => remote.id === id)

/** Stops background timers held by remotes. Called when the app quits. */
export function disposeRemotes(): void {
  steamRemote.dispose()
  wallhavenRemote.dispose()
  dharmxRemote.dispose()
  bjarneoRemote.dispose()
}
