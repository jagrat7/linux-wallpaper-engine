import { useEffect, useRef } from 'react'
import { QueryClient, queryOptions } from '@tanstack/react-query'
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
  Schedule,
  Stream,
} from 'effect'
import { RpcClient, type RpcClientError, RpcSerialization } from 'effect/rpc'
import { Socket } from 'effect/socket'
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

export type RpcTag = AppRpc['_tag']
type Output<T extends RpcTag> = RpcOutput<AppRpc, T>
type StreamTag = {
  [T in RpcTag]: Output<T> extends Stream.Stream<unknown, unknown, unknown> ? T : never
}[RpcTag]
type StreamElement<T extends StreamTag> =
  Output<T> extends Stream.Stream<infer A, unknown, unknown> ? A : never

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30000, // 30 seconds
      refetchOnWindowFocus: true, // Refetch when window gains focus
    },
  },
})

declare global {
  interface Window {
    electronRpc?: { connect: () => void }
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

// Refetches everything after a reconnect, since the invalidations sent meanwhile were missed
let connectedBefore = false
const ConnectionHooksLive = Layer.succeed(RpcClient.ConnectionHooks)({
  onConnect: Effect.sync(() => {
    if (connectedBefore) void queryClient.invalidateQueries()
    connectedBefore = true
  }),
  onDisconnect: Effect.void,
})

class AppClient extends Context.Service<
  AppClient,
  RpcClient.RpcClient.Flat<AppRpc, RpcClientError.RpcClientError>
>()('linux-wallpaper-engine/AppClient') {}

const runtime = ManagedRuntime.make(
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
  ),
)

/** Closes the connection and stops every call and stream still running on it. */
export const disposeRpcClient = () => runtime.dispose()

if (import.meta.hot) import.meta.hot.dispose(disposeRpcClient)
if (!isElectronRenderer()) {
  window.addEventListener('pagehide', () => void disposeRpcClient(), { once: true })
}

// The flat client's result depends on the tag, which TypeScript cannot narrow
// for a generic tag; every typed helper below goes through this one call.
const send = (tag: RpcTag, input: unknown) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  AppClient.use((client) => client(tag, input as never) as Effect.Effect<unknown, unknown>)

const toError = (cause: Cause.Cause<unknown>): Error => {
  const error = Cause.squash(cause)
  return error instanceof Error ? error : new Error(String(error))
}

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

const callUntyped = async (tag: RpcTag, input: unknown): Promise<unknown> => {
  if (!isElectronRenderer() && tag.startsWith('window.')) return inBrowserTab(tag, input)
  const exit = await runtime.runPromiseExit(send(tag, input))
  if (Exit.isSuccess(exit)) return exit.value
  throw toError(exit.cause)
}

/** Calls one procedure. Rejects with the procedure's typed error, or an Error for a defect. */
export const rpcCall = <T extends RpcTag>(tag: T, ...[input]: RpcInputArgs<AppRpc, T>) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  callUntyped(tag, input) as Promise<Output<T>>

/** The query key of a procedure, or of every input to it when `input` is left out. */
export const rpcKey = (tag: RpcTag, input?: unknown): readonly unknown[] =>
  input === undefined ? [tag] : [tag, input]

/** TanStack Query options for a procedure: `useQuery(rpcQuery('settings.get'))`. */
export const rpcQuery = <T extends RpcTag>(tag: T, ...args: RpcInputArgs<AppRpc, T>) =>
  queryOptions({
    queryKey: rpcKey(tag, args[0]),
    queryFn: () => rpcCall(tag, ...args),
  })

/** TanStack mutation options for a procedure: `useMutation(rpcMutation('settings.update'))`. */
export const rpcMutation = <T extends RpcTag>(tag: T) => ({
  mutationKey: [tag],
  mutationFn: (input: RpcInput<AppRpc, T>) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    callUntyped(tag, input) as Promise<Output<T>>,
})

/**
 * Refetches the queries of a procedure, for one input or all of them. TanStack Query waits for a
 * query's first fetch instead of restarting it, so one under way is followed by a second.
 */
export const invalidate = async (tag: RpcTag, input?: unknown) => {
  const filters = { queryKey: rpcKey(tag, input) }
  const firstFetches = queryClient
    .getQueryCache()
    .findAll({ ...filters, fetchStatus: 'fetching' })
    .flatMap(({ state, promise }) => (state.data === undefined && promise ? [promise] : []))
  await queryClient.invalidateQueries(filters)
  if (firstFetches.length === 0) return
  // `invalidateQueries` does not wait for a query whose page was left
  await Promise.allSettled(firstFetches)
  await queryClient.invalidateQueries(filters)
}

/**
 * Follows a streaming procedure while the component is mounted, and
 * resubscribes after the connection drops.
 */
export function useRpcStream<T extends StreamTag>(
  tag: T,
  input: RpcInput<AppRpc, T>,
  onData: (value: StreamElement<T>) => void,
) {
  const onDataRef = useRef(onData)
  useEffect(() => {
    onDataRef.current = onData
  })
  const inputKey = JSON.stringify(input)

  useEffect(() => {
    const follow = AppClient.use((client) =>
      Stream.runForEach(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        client(tag, input as never) as unknown as Stream.Stream<StreamElement<T>, unknown>,
        (value) => Effect.sync(() => onDataRef.current(value)),
      ),
    ).pipe(Effect.retry(Schedule.spaced('1 second')))
    const fiber = runtime.runFork(follow)
    return () => void runtime.runFork(Fiber.interrupt(fiber))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `input` is compared by value through inputKey
  }, [tag, inputKey])
}
