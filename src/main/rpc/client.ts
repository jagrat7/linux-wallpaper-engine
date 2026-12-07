import { Effect, type Layer, type ManagedRuntime } from 'effect'
import { RpcTest, type Rpc, type RpcGroup } from 'effect/rpc'
import type { RpcInputArgs, RpcOutput } from '../../shared/rpc'

/**
 * Calls a group's handlers in this process, with no transport and no
 * serialization (ADR 0007), on `runtime`, which provides the services the
 * handlers use. The tray and route tests use it, and so will the CLI (JAG-90).
 */
export const inProcessCaller =
  <Rpcs extends Rpc.Any, E, R>(
    group: RpcGroup.RpcGroup<Rpcs>,
    handlers: Layer.Layer<Rpc.ToHandler<Rpcs>, E, R>,
    runtime: ManagedRuntime.ManagedRuntime<R, unknown>,
  ) =>
  <const Tag extends Rpcs['_tag']>(
    tag: Tag,
    ...[input]: RpcInputArgs<Rpcs, Tag>
  ): Promise<RpcOutput<Rpcs, Tag>> =>
    RpcTest.makeClient(group, { flatten: true }).pipe(
      Effect.flatMap((client) => {
        // The flat client's result type depends on the tag, which TypeScript cannot narrow here
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const call = client as unknown as (
          tag: Tag,
          input: unknown,
        ) => Effect.Effect<RpcOutput<Rpcs, Tag>, unknown>
        return call(tag, input)
      }),
      Effect.scoped,
      Effect.provide(handlers),
      runtime.runPromise,
    )
