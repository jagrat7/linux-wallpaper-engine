import { Context, Effect, Exit, Layer, Scope } from 'effect'
import { FetchHttpClient, HttpClient } from 'effect/http'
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
 * invalidation service. Their timers, requests and downloads are fibers in one
 * scope, which closes when the layer is released or the app quits.
 */
export class RemoteService extends Context.Service<
  RemoteService,
  {
    /** Every remote. */
    readonly remotes: readonly IRemote[]

    /** The remote for `id`, or undefined when this version does not have one. */
    remoteFor(id: RemoteId): IRemote | undefined

    /** Stops the remotes' timers, requests and downloads. Called when the app quits. */
    disposeRemotes(): void
  }
>()('wallpaperx/RemoteService') {
  static readonly layer = Layer.effect(
    RemoteService,
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      const emitStatusChange = () => invalidation.emit('remote.status')
      const emitControlsChange = () => invalidation.emit('remote.controls')
      // A scope of their own, so quitting can close it before the layer is released
      const scope = yield* Scope.fork(yield* Effect.scope)
      const remotes: readonly IRemote[] = yield* Effect.all([
        SteamRemote.make({ emitStatusChange }),
        WallhavenRemote.make({ emitStatusChange }),
        DharmxRemote.make({ emitStatusChange, emitControlsChange }),
        BjarneoRemote.make({ emitStatusChange, emitControlsChange }),
      ]).pipe(Scope.provide(scope))

      return RemoteService.of({
        remotes,
        remoteFor: (id) => remotes.find((remote) => remote.id === id),
        disposeRemotes: () => {
          Effect.runFork(Scope.close(scope, Exit.void))
        },
      })
    }),
  ).pipe(
    Layer.provide(FetchHttpClient.layer),
    // Requests to Wallhaven and GitHub carry no trace headers, as before Effect sent them
    Layer.provide(Layer.succeed(HttpClient.TracerPropagationEnabled, false)),
  )
}
