import { useCallback, useContext } from 'react'
import {
  Cause,
  Context,
  Duration,
  Effect,
  Equal,
  Fiber,
  Layer,
  Option,
  Schedule,
  type Schema,
  type Stream,
} from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity'
import { type Rpc, RpcClient, type RpcClientError, RpcSerialization } from 'effect/rpc'
import { Socket } from 'effect/socket'
import { RegistryContext, scheduleTask } from '@effect/atom-react'
import {
  AppRpcs,
  type AppRpc,
  type RpcInput,
  type RpcInputArgs,
  type RpcOutput,
} from '../../shared/rpc'
import { portAsWebSocket, RPC_PORT_CHANNEL } from '../../shared/rpc/port'
import { DEV_API_PATH } from '@wallpaperx/contracts/development'
import { isElectronRenderer } from './platform'
import { replaceEqualDeep } from './utils'

export type RpcTag = AppRpc['_tag']
type Output<T extends RpcTag> = RpcOutput<AppRpc, T>
type StreamTag = {
  [T in RpcTag]: Output<T> extends Stream.Stream<unknown, unknown, unknown> ? T : never
}[RpcTag]
type CallTag = Exclude<RpcTag, StreamTag>
type StreamElement<T extends StreamTag> =
  Output<T> extends Stream.Stream<infer A, unknown, unknown> ? A : never

/** What a procedure fails with: its own typed error, or the connection's. */
export type RpcError<T extends RpcTag> =
  | Rpc.Error<Rpc.ExtractTag<AppRpc, T>>
  | RpcClientError.RpcClientError

declare global {
  interface Window {
    electronRpc?: { connect: () => void; filePath: (file: File) => string }
  }
}

// The app window asks the preload for a MessagePort; each port is one connection (ADR 0007)
const requestPort = Effect.callback<Socket.WebSocketLike>((resume) => {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || event.data !== RPC_PORT_CHANNEL) return
    window.removeEventListener('message', onMessage)
    const [port] = event.ports
    resume(
      Effect.succeed(
        portAsWebSocket({
          postMessage: (data) => port.postMessage(data),
          close: () => port.close(),
          listen(onPortMessage, onClose) {
            port.addEventListener('message', (message) => onPortMessage(message.data))
            port.addEventListener('close', onClose)
            port.start()
          },
        }),
      ),
    )
  }
  window.addEventListener('message', onMessage)
  window.electronRpc?.connect()
  return Effect.sync(() => window.removeEventListener('message', onMessage))
})

const devApiUrl = () =>
  `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${DEV_API_PATH}`

const SocketLive = isElectronRenderer()
  ? Layer.effect(Socket.Socket)(
      Socket.fromWebSocket(
        Effect.acquireRelease(requestPort, (port) => Effect.sync(() => port.close())),
      ),
    )
  : Socket.layerWebSocket(Effect.sync(devApiUrl)).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    )

/** The main process's procedures, as one flat client over the app's connection. */
export class AppClient extends Context.Service<
  AppClient,
  RpcClient.RpcClient.Flat<AppRpc, RpcClientError.RpcClientError>
>()('linux-wallpaper-engine/AppClient') {}

/** A query: the procedure and the input its atom reads. */
interface QueryKey {
  readonly tag: RpcTag
  readonly input: unknown
}

// The query each cache atom holds, so invalidation can find them among the registry's nodes
const queryKeys = new WeakMap<Atom.Atom<unknown>, QueryKey>()

const queryNodes = (registry: AtomRegistry.AtomRegistry, match: (key: QueryKey) => boolean) =>
  Array.from(registry.getNodes().values()).filter((node) => {
    const key = queryKeys.get(node.atom)
    return key !== undefined && match(key)
  })

/**
 * Refetches the matching queries when run. Only shown ones run then unless `inactive`; the
 * others refetch when next shown. Answers once those that ran have settled.
 */
const refreshQueries = (
  registry: AtomRegistry.AtomRegistry,
  match: (key: QueryKey) => boolean,
  inactive = false,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const nodes = queryNodes(registry, match)
    const running = nodes.filter((node) => inactive || !node.canBeRemoved)
    nodes.forEach((node) => registry.refresh(node.atom))
    return Effect.forEach(
      running,
      (node) =>
        Effect.ignore(AtomRegistry.getResult(registry, node.atom, { suspendOnWaiting: true })),
      { concurrency: 'unbounded', discard: true },
    )
  })

const matchTags =
  (tags: ReadonlyArray<RpcTag>, input?: unknown) =>
  (key: QueryKey): boolean =>
    tags.includes(key.tag) && (input === undefined || Equal.equals(key.input, input))

/**
 * Refetches the queries of these procedures, for one input or every input when it is left
 * out, and waits for the shown ones. `inactive` refetches the hidden ones too.
 */
export const refetch = (
  registry: AtomRegistry.AtomRegistry,
  tags: ReadonlyArray<RpcTag>,
  options?: { readonly input?: unknown; readonly inactive?: boolean },
): Effect.Effect<void> =>
  refreshQueries(registry, matchTags(tags, options?.input), options?.inactive)

/**
 * The data each cached query of a procedure holds, shown or not, without fetching; for one
 * input, or every input when it is left out.
 */
export const cachedData = <T extends CallTag>(
  registry: AtomRegistry.AtomRegistry,
  tag: T,
  input?: RpcInput<AppRpc, T>,
): Array<Output<T>> =>
  queryNodes(registry, matchTags([tag], input)).flatMap((node) => {
    const data = Option.flatMap(node.valueOption(), (result) =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      AsyncResult.value(result as AsyncResult.AsyncResult<Output<T>, unknown>),
    )
    return Option.isSome(data) ? [data.value] : []
  })

// Refetches everything after a reconnect, since the invalidations sent meanwhile were missed
const ConnectionHooksLive = Layer.effect(RpcClient.ConnectionHooks)(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry
    let connectedBefore = false
    return {
      onConnect: Effect.suspend(() => {
        const reconnect = connectedBefore
        connectedBefore = true
        return reconnect
          ? Effect.asVoid(Effect.forkDetach(refreshQueries(registry, () => true)))
          : Effect.void
      }),
      onDisconnect: Effect.void,
    }
  }),
)

// A browser that blocks site storage throws on reading `localStorage`. Saved preferences then
// last only for the page, so the RPC client on the same runtime still starts
const StorageLive = Layer.unwrap(
  Effect.sync(() => {
    try {
      const storage = localStorage
      return KeyValueStore.layerStorage(() => storage)
    } catch {
      return KeyValueStore.layerMemory
    }
  }),
)

/**
 * The renderer's one Effect runtime: the RPC client over the app's connection, and the window's
 * localStorage. Every atom that runs an effect runs on it; the connection closes when `registry`
 * is disposed. Building it opens no connection, so localStorage reads on the first render.
 */
export const runtime = Atom.runtime(
  Layer.effect(AppClient)(RpcClient.make(AppRpcs, { flatten: true })).pipe(
    Layer.provide(
      RpcClient.layerProtocolSocket({
        retryTransientErrors: true,
        // A MessagePort fires `close` when the other end goes away, so only the browser's WebSocket needs pings
        pingInterval: isElectronRenderer() ? Infinity : undefined,
      }),
    ),
    Layer.provide(SocketLive),
    Layer.provide(RpcSerialization.layerJson),
    Layer.provide(ConnectionHooksLive),
    Layer.provideMerge(StorageLive),
  ),
)

/** A state atom saved in localStorage under `key` as JSON, read back on the next launch. */
export const localStorageAtom = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  key: string,
  schema: S,
  defaultValue: S['Type'],
) => Atom.kvs({ runtime, key, schema, defaultValue: () => defaultValue }).pipe(Atom.keepAlive)

// Window actions in a browser tab belong to the tab, never a native window
const inBrowserTab = (tag: RpcTag, input: unknown): unknown => {
  if (tag === 'window.openExternal' && typeof input === 'object' && input && 'url' in input) {
    const url = new URL(String(input.url))
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      window.open(url.href, '_blank', 'noopener,noreferrer')
    }
  }
  return { success: true }
}

/** Calls one procedure. Fails with the procedure's typed error, or the connection's. */
export const call = <T extends CallTag>(
  tag: T,
  ...[input]: RpcInputArgs<AppRpc, T>
): Effect.Effect<Output<T>, RpcError<T>, AppClient> =>
  !isElectronRenderer() && tag.startsWith('window.')
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      Effect.sync(() => inBrowserTab(tag, input) as Output<T>)
    : // The flat client's result depends on the tag, which TypeScript cannot narrow for a generic tag
      AppClient.use(
        (client) =>
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          client(tag, input as never) as unknown as Effect.Effect<Output<T>, RpcError<T>>,
      )

/** Follows a streaming procedure. */
export const stream = <T extends StreamTag>(tag: T, input: RpcInput<AppRpc, T>) =>
  AppClient.use((client) =>
    Effect.succeed(
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      client(tag, input as never) as unknown as Stream.Stream<StreamElement<T>, RpcError<T>>,
    ),
  )

/** How a query reads its procedure. Each set of options is its own atom over a shared cache. */
export interface QueryOptions {
  /** False reads nothing, as a query that has not started. */
  readonly enabled?: boolean
  /** Refetches this often, in milliseconds, while shown and the window is visible. */
  readonly refetchInterval?: number
  /** How long a result is fresh; a stale one refetches when shown again or the window is focused. */
  readonly staleTime?: Duration.Input
  /** False shows the first failure instead of trying three more times. */
  readonly retry?: boolean
}

const STALE_TIME = Duration.seconds(30)
// How long a query no one shows keeps its result, to show at once when it is shown again
const CACHE_TIME = Duration.minutes(5)
// Three more tries, waiting 1, 2 and 4 seconds
const RETRY = { times: 3, schedule: Schedule.exponential('1 second') }

/** A query's atom: reads its result, and a written `Some` shows that data until `None` is written. */
export type QueryAtom<A, E = unknown> = Atom.Writable<
  AsyncResult.AsyncResult<A, E>,
  Option.Option<A>
>

const idleQuery = Atom.writable(
  () => AsyncResult.initial(),
  () => undefined,
).pipe(Atom.keepAlive)

const cacheAtom = Atom.family((key: QueryKey & { readonly retry: boolean }) => {
  const fetch = runtime.atom((get) => {
    const previous = get
      .self<AsyncResult.AsyncResult<unknown, unknown>>()
      .pipe(Option.flatMap(AsyncResult.value), Option.getOrUndefined)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const read = call(key.tag as CallTag, key.input as never) as Effect.Effect<
      unknown,
      unknown,
      AppClient
    >
    return (key.retry ? Effect.retry(read, RETRY) : read).pipe(
      // A refetch that finds the same data keeps the objects already shown
      Effect.map((value) => replaceEqualDeep(previous, value)),
    )
  })
  // Data shown in place of the fetched result, such as a change not saved yet; refetches cannot replace it
  const shown = Atom.make(Option.none<unknown>())
  const cache: QueryAtom<unknown> = Atom.writable(
    (get) => {
      const fetched = get(fetch)
      return Option.match(get(shown), {
        onNone: () => fetched,
        onSome: (value) => AsyncResult.success(value, { waiting: fetched.waiting }),
      })
    },
    (ctx, value: Option.Option<unknown>) => ctx.set(shown, value),
    (refresh) => refresh(fetch),
  ).pipe(Atom.setIdleTTL(CACHE_TIME))
  queryKeys.set(cache, key)
  return cache
})

// Polls while shown, and waits while the window is hidden
const poll =
  (interval: number) =>
  <R, W>(self: Atom.Writable<R, W>): Atom.Writable<R, W> =>
    Atom.transform(
      self,
      (get) => {
        const timer = setInterval(() => {
          if (document.visibilityState !== 'hidden') get.refresh(self)
        }, interval)
        get.addFinalizer(() => clearInterval(timer))
        get.subscribe(self, (value) => get.setSelf(value))
        return get.once(self)
      },
      { initialValueTarget: self },
    )

const queryAtom = Atom.family(
  (
    key: QueryKey & Required<Omit<QueryOptions, 'enabled' | 'staleTime'>> & { staleTime: number },
  ) => {
    const cache = cacheAtom({ tag: key.tag, input: key.input, retry: key.retry })
    const fresh = Atom.swr(cache, {
      staleTime: key.staleTime,
      revalidateOnFocus: Number.isFinite(key.staleTime),
      focusSignal: Atom.windowFocusSignal,
    })
    return key.refetchInterval > 0 ? poll(key.refetchInterval)(fresh) : fresh
  },
)

/**
 * A procedure's result as an atom, shared by every reader of the same input. It refetches
 * when stale on focus, when main announces it changed, and when `refetch` names it.
 */
export const rpcQuery = <T extends CallTag>(
  tag: T,
  ...args: [...RpcInputArgs<AppRpc, T>, options?: QueryOptions]
): QueryAtom<Output<T>, RpcError<T>> => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const [input, options] = args as unknown as [unknown, QueryOptions | undefined]
  const atom =
    options?.enabled === false
      ? idleQuery
      : queryAtom({
          tag,
          input,
          refetchInterval: options?.refetchInterval ?? 0,
          staleTime: Duration.toMillis(Duration.fromInputUnsafe(options?.staleTime ?? STALE_TIME)),
          retry: options?.retry ?? true,
        })
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return atom as unknown as ReturnType<typeof rpcQuery<T>>
}

// Shows `update`'s data in `query` while `effect` runs, puts back the fetched result if it
// fails, and refetches the query once it settles
const withOptimistic =
  <A>(
    registry: AtomRegistry.AtomRegistry,
    [query, update]: readonly [QueryAtom<A>, (current: A | undefined) => A | undefined],
  ) =>
  <B, E, R>(effect: Effect.Effect<B, E, R>): Effect.Effect<B, E, R> =>
    Effect.suspend(() => {
      const next = update(dataOf(registry.get(query)))
      if (next !== undefined) registry.set(query, Option.some(next))
      const showFetched = Effect.sync(() => registry.set(query, Option.none()))
      const refetchQuery = Effect.suspend(() => {
        registry.refresh(query)
        return Effect.ignore(AtomRegistry.getResult(registry, query, { suspendOnWaiting: true }))
      })
      return effect.pipe(
        Effect.onError(() => showFetched),
        Effect.ensuring(Effect.andThen(refetchQuery, showFetched)),
      )
    })

/**
 * An effect that calls procedures, as a function atom: writing its input runs it, and the atom
 * reads as the last call's result. A call keeps running when a newer one starts or its reader
 * unmounts, but the writers of calls that overlap all read the newest one's result; `rpcCalls`
 * gives each call its own.
 */
export const rpcAction = <Arg, A, E>(
  f: (arg: Arg, get: Atom.FnContext) => Effect.Effect<A, E, AppClient>,
) => runtime.fn((arg: Arg, get) => Effect.forkDetach(f(arg, get)).pipe(Effect.flatMap(Fiber.join)))

/**
 * An effect that calls procedures, as one function atom per call, for `useAtomCall`. Calls that
 * overlap each settle with their own result, and none cuts another short.
 */
export const rpcCalls = <Arg, A, E>(
  f: (arg: Arg, get: Atom.FnContext) => Effect.Effect<A, E, AppClient>,
) => Atom.family((_call: number) => runtime.fn(f))

let nextCall = 0

/**
 * Calls an `rpcCalls` action. Where `useAtomSet(atom, { mode: 'promise' })` settles with whatever
 * its one atom reads next, this writes the input to the call's own atom, so the promise settles
 * with that call's result or rejects with its error. The call runs to its end even when the
 * component that made it unmounts.
 */
export const useAtomCall = <Arg, A, E>(
  family: (call: number) => Atom.AtomResultFn<Arg, A, E>,
): ((arg: Arg) => Promise<A>) => {
  const registry = useContext(RegistryContext)
  return useCallback(
    (arg: Arg) => {
      const atom = family(nextCall++)
      registry.set(atom, arg)
      return new Promise<A>((resolve, reject) => {
        const settle = (result: AsyncResult.AsyncResult<A, E>) => {
          if (AsyncResult.isInitial(result) || result.waiting) return false
          if (AsyncResult.isSuccess(result)) resolve(result.value)
          else reject(Cause.squash(result.cause))
          return true
        }
        if (settle(registry.get(atom))) return
        const cancel = registry.subscribe(atom, (result) => {
          if (settle(result)) cancel()
        })
      })
    },
    [registry, family],
  )
}

/**
 * A procedure as a function atom: writing its input calls it, and the atom reads as the last
 * call's result. A call keeps running when a newer one starts or its reader unmounts.
 * `invalidates` refetches those procedures' queries once the call settles. `optimistic`
 * shows the data a call will leave in a query while it runs, as `update` makes it from the
 * query's data; a failure puts back what was fetched, and the query refetches once it settles.
 */
export const rpcMutation = <T extends CallTag, A = never>(
  tag: T,
  options?: {
    readonly invalidates?: ReadonlyArray<RpcTag>
    readonly optimistic?: (
      input: RpcInput<AppRpc, T>,
    ) => readonly [query: QueryAtom<A>, update: (current: A | undefined) => A | undefined]
  },
) =>
  rpcAction((input: RpcInput<AppRpc, T>, get) => {
    const optimistic = options?.optimistic?.(input)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const sent = call(tag, ...([input] as RpcInputArgs<AppRpc, T>))
    return (optimistic ? withOptimistic(get.registry, optimistic)(sent) : sent).pipe(
      Effect.ensuring(
        options?.invalidates
          ? Effect.asVoid(Effect.forkDetach(refetch(get.registry, options.invalidates)))
          : Effect.void,
      ),
    )
  })

/**
 * Refetches the queries of these procedures, as `refetch` does; with
 * `useAtomSet(invalidateAtom, { mode: 'promise' })` the promise settles once they have.
 */
export const invalidateAtom = Atom.fn(
  (tags: ReadonlyArray<RpcTag>, get) => refetch(get.registry, tags),
  { concurrent: true },
)

/** A query or call's data: the last success, kept while it refetches and after a failed refetch. */
export const dataOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): A | undefined =>
  Option.getOrUndefined(AsyncResult.value(result))

/** Why a query or call failed: its typed error, or an Error for a defect. */
export const errorOf = <A, E>(result: AsyncResult.AsyncResult<A, E>): E | Error | undefined => {
  if (!AsyncResult.isFailure(result)) return undefined
  const error = Cause.squash(result.cause)
  return error instanceof Error ? error : new Error(String(error))
}

/** True while a query loads for the first time, as React Query's `isLoading`. */
export const isLoading = <A, E>(result: AsyncResult.AsyncResult<A, E>): boolean =>
  AsyncResult.isInitial(result) && result.waiting

/** Every atom's state, which the app provides to the atom hooks. */
export const registry = AtomRegistry.make({ scheduleTask, defaultIdleTTL: 400 })

/** Closes the connection and stops every call and stream still running on it. */
const disposeRpcClient = () => registry.dispose()

if (import.meta.hot) import.meta.hot.dispose(disposeRpcClient)
if (!isElectronRenderer()) {
  window.addEventListener('pagehide', disposeRpcClient, { once: true })
}
