import type { RemoteId } from '@wallpaperx/contracts/remote'
import type { IRemote, IRemoteService } from './remote.interface'
import { bjarneoRemote } from './index-catalog/bjarneo/bjarneo'
import { dharmxRemote } from './index-catalog/dharmx/dharmx'
import { steamRemote } from './steam/steam'
import { wallhavenRemote } from './wallhaven/wallhaven'

export type { IRemote } from './remote.interface'

/** The remotes this version has. A static list, like providers and renderers; there is no registry. */
export const remoteService = {
  /** Every remote. */
  remotes: [steamRemote, wallhavenRemote, dharmxRemote, bjarneoRemote],

  /** The remote for `id`, or undefined when this version does not have one. */
  remoteFor(id: RemoteId): IRemote | undefined {
    return remoteService.remotes.find((remote) => remote.id === id)
  },

  /** Stops background timers held by remotes. Called when the app quits. */
  disposeRemotes(): void {
    steamRemote.dispose()
    wallhavenRemote.dispose()
    dharmxRemote.dispose()
    bjarneoRemote.dispose()
  },
} satisfies IRemoteService
