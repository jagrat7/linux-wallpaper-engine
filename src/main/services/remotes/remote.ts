import { Context, Effect, Layer } from 'effect'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import { InvalidationService } from '../invalidation'
import type { IRemote } from './remote.interface'
import { BjarneoRemote } from './index-catalog/bjarneo/bjarneo'
import { DharmxRemote } from './index-catalog/dharmx/dharmx'
import { SteamRemote } from './steam/steam'
import { WallhavenRemote } from './wallhaven/wallhaven'

/**
 * The remotes this version has. A static list, like providers and renderers;
 * there is no registry. Each announces its status and controls on the
 * invalidation service, and stops its background timers when the layer is released.
 */
export class RemoteService extends Context.Service<
  RemoteService,
  {
    /** Every remote. */
    readonly remotes: readonly IRemote[]

    /** The remote for `id`, or undefined when this version does not have one. */
    remoteFor(id: RemoteId): IRemote | undefined

    /** Stops background timers held by remotes. Called when the app quits. */
    disposeRemotes(): void
  }
>()('wallpaperx/RemoteService') {
  static readonly layer = Layer.effect(
    RemoteService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      const emitStatusChange = () => invalidation.emit('remote.status')
      const emitControlsChange = () => invalidation.emit('remote.controls')
      const steam = new SteamRemote({ emitStatusChange })
      const wallhaven = new WallhavenRemote({ emitStatusChange })
      const dharmx = new DharmxRemote({ emitStatusChange, emitControlsChange })
      const bjarneo = new BjarneoRemote({ emitStatusChange, emitControlsChange })
      const remotes: readonly IRemote[] = [steam, wallhaven, dharmx, bjarneo]

      const disposeRemotes = () => {
        steam.dispose()
        wallhaven.dispose()
        dharmx.dispose()
        bjarneo.dispose()
      }
      yield* Effect.addFinalizer(() => Effect.sync(disposeRemotes))

      return RemoteService.of({
        remotes,
        remoteFor: (id) => remotes.find((remote) => remote.id === id),
        disposeRemotes,
      })
    }),
  )
}
