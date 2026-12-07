import { Effect } from 'effect'
import { isRemoteUnavailableError, type RemoteId } from '@wallpaperx/contracts/remote'
import { RemoteRpcs } from '../../../shared/rpc/remote'
import { RemoteUnavailable } from '../../../shared/rpc/schema'
import { RemoteService } from '../../services/remotes/remote'

const callRemote = <A>(call: () => Promise<A>): Effect.Effect<A, RemoteUnavailable> =>
  Effect.tryPromise({
    try: call,
    catch: (error) => {
      if (isRemoteUnavailableError(error)) {
        return new RemoteUnavailable({ message: error.message })
      }
      throw error
    },
  })

export const RemoteHandlers = RemoteRpcs.toLayer(
  Effect.gen(function* () {
    const remotes = yield* RemoteService

    const resolveRemote = (id: RemoteId) =>
      Effect.fromNullishOr(remotes.remoteFor(id)).pipe(
        Effect.mapError(
          () => new RemoteUnavailable({ message: `Remote "${id}" is not available yet.` }),
        ),
      )

    return {
      'remote.list': () => Effect.sync(() => remotes.remotes.map((remote) => remote.id)),
      'remote.controls': ({ remote }) =>
        resolveRemote(remote).pipe(Effect.map((driver) => driver.controls)),
      'remote.status': ({ remote }) =>
        resolveRemote(remote).pipe(Effect.map((driver) => driver.status())),
      'remote.browse': ({ remote, query }) =>
        resolveRemote(remote).pipe(
          Effect.flatMap((driver) => callRemote(() => driver.browse(query))),
        ),
      'remote.mutate': ({ remote, action }) =>
        resolveRemote(remote).pipe(
          Effect.flatMap((driver) => callRemote(() => driver.mutate(action))),
        ),
    }
  }),
)
