import type { Layer, ManagedRuntime } from 'effect'
import type { Rpc, RpcGroup } from 'effect/rpc'
import { inProcessCaller as inProcessClient } from '../../src/main/rpc/client'
import type { RpcInputArgs, RpcOutput } from '../../src/shared/rpc'

/**
 * Calls a group's handlers in this process on `runtime`, which provides the
 * services the handlers use, as the tray does (`src/main/rpc/client.ts`). Each
 * call answers with a promise of the procedure's result.
 */
export const inProcessCaller = <Rpcs extends Rpc.Any, E, R>(
  group: RpcGroup.RpcGroup<Rpcs>,
  handlers: Layer.Layer<Rpc.ToHandler<Rpcs>, E, R>,
  runtime: ManagedRuntime.ManagedRuntime<R, unknown>,
) => {
  const call = inProcessClient(group, handlers)
  return <const Tag extends Rpcs['_tag']>(
    tag: Tag,
    ...input: RpcInputArgs<Rpcs, Tag>
  ): Promise<RpcOutput<Rpcs, Tag>> => runtime.runPromise(call(tag, ...input))
}
