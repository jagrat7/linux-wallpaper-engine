# 7. The UI talks to the main process over Effect RPC

Status: accepted, 2026-11-29. Issue: JAG-205. Amends ADR 0004.

## Context

The UI (`src/renderer`) calls the main process through tRPC: `trpc-electron` over Electron IPC in the app window, and tRPC's WebSocket adapter for the dev browser tab (`src/main/development/gateway.ts`). The services behind those calls are moving to Effect, and the CLI (JAG-90) and the remotes (ADR 0004) need to call the same procedures. The plan was always Effect RPC, but it was never written down, so every call went through tRPC.

tRPC gave us one thing Effect RPC must keep: one definition per call, typed end to end. It also had gaps we want closed:

- Input is checked with Zod, but output and errors are untyped on the wire. A known failure, such as Steam not running, travels as a `PRECONDITION_FAILED` code that the UI has to guess at.
- The router can only be called through a tRPC client. The CLI would need an HTTP server or a second copy of the routes.
- Subscriptions are tRPC observables, a third streaming model beside Node events and Effect streams.

## Decision

Every call the UI makes is an Effect RPC procedure (`effect/rpc`, `effect@4.1.7`). The procedures form one `RpcGroup`, `AppRpcs`, served by one `RpcServer` in the main process.

```text
src/shared/rpc/            what each procedure takes, returns and fails with (no Node, no Electron)
├── <domain>.ts            one RpcGroup per domain: wallpaper, playlist, settings, ...
├── schema.ts              contract<T>() and the shared error classes
└── index.ts               AppRpcs = every group merged
├── port.ts                portAsWebSocket(): a MessagePort dressed as a WebSocket, for both ends
src/main/rpc/
├── routes/<domain>.ts     the handlers: <Domain>Rpcs.toLayer({ ... }), thin as before
├── server.ts              AppHandlers, the one RpcServer, acceptSocket()
├── electron.ts            hands each window a MessagePort and accepts it as a socket
└── client.ts              inProcessCaller(): calls handlers with no transport
src/main/utils/rpc.ts      acceptingSocketServer(): the SocketServer that acceptSocket feeds
src/renderer/lib/rpc.ts    the client, plus rpcQuery / rpcMutation / invalidate / useRpcStream
```

### Transport: a MessagePort, carried by the built-in socket protocol

Effect RPC ships socket, WebSocket, HTTP, worker and stdio protocols, but nothing for Electron IPC. We use a `MessagePort` and wrap it as an Effect `Socket`, so the built-in socket protocol carries it.

1. The preload exposes `electronRpc.connect()`. The UI calls it and the preload sends `rpc:connect` over `ipcRenderer`.
2. Main checks that the sender is the app window, makes a `MessageChannelMain`, keeps `port1` and posts `port2` back. The preload forwards it into the page with `window.postMessage`, since `contextBridge` cannot pass a port.
3. Each side wraps its end as a `WebSocketLike` (open at once, `send` is `postMessage`, `close` is `port.close`) and turns it into a `Socket` with `Socket.fromWebSocket`. The port only starts when the socket adds its `message` listener, so nothing sent early is lost. Main hands that socket to the RPC server; the UI hands it to `RpcClient.layerProtocolSocket`.

Why a port and not `ipcMain` channels:

- **One channel per window, no global listeners.** `ipcMain.handle` channels are process-wide; a port belongs to the window that asked for it, and its `close` event tells the server the window has gone, so the server drops that client's streams.
- **The protocol is already written.** Wrapped as a socket, the port gets the same framing, request ids, pings, stream acks, interrupts and disconnect handling as the WebSocket. Our code is the ~40-line adapter, not a protocol.
- **One server for every connection.** Main runs one socket `RpcServer` whose sockets come from a small `SocketServer` we feed: a port per window, plus a WebSocket per dev browser tab. Both transports run the same server code path, so a bug in one shows up in the other.
- **Reloads are cheap.** A reload makes a new port; the old one closes and its client is cleaned up.

`ipcMain` channels were the fallback. They would need a hand-written `RpcServer.Protocol` with our own framing, client ids and disconnect detection, which is what the socket protocol already does.

### The dev browser tab uses the built-in WebSocket

`gateway.ts` keeps its HTTP server, the origin check and `/api/media`. Each WebSocket it accepts on `DEV_API_PATH` goes to the same server through `acceptSocket`, as a port does. The tab uses `Socket.layerWebSocket` with `RpcClient.layerProtocolSocket`, which reconnects on its own; a `ConnectionHooks.onConnect` refetches every query after a reconnect, as `createWSClient({ onOpen })` did. `window.maximize` and `window.openExternal` still run in the tab itself and never reach main.

### Serialization

`RpcSerialization.json` on both transports. Strings over the port cost a `JSON.stringify` per message, which is nothing at this app's message rates, and it means the window and the browser tab encode exactly the same bytes.

Inputs are real Effect Schemas and are checked on both ends: the client encodes the payload before it sends it, the server decodes it before the handler runs.

Outputs are the shared types from `src/shared/contracts` (`Wallpaper`, `Playlist`, `AppSettings`, ...). They stay TypeScript interfaces, and a procedure names them with `contract<T>()`, a typed declaration that passes the value through. On the wire it encodes as `JSON.stringify` does, so a field set to `undefined` (an active wallpaper with no playlist) is dropped rather than failing the JSON codec. That is what tRPC did too: the values are plain JSON built by our own process, and writing an Effect Schema for every interface would redefine every shared type, which AGENTS.md forbids. When a shared type becomes an Effect Schema (the database stack is moving some), its procedures swap `contract<T>()` for that schema and get checked output for free.

### Invalidation is a streaming procedure

`invalidation.onInvalidate` is `Rpc.make(..., { stream: true })`. Its handler is a `Stream.callback` that subscribes to the invalidation service and unsubscribes when the stream ends. A window's stream ends when its port closes. Remote connection and download updates flow through `'remote.status'` on the same stream.

### The UI keeps TanStack Query

TanStack Query still does caching, refetching and invalidation. The client sits underneath it, and four generic helpers replace the tRPC hooks; there is no hook per procedure.

```ts
useQuery(rpcQuery('settings.get'))
useQuery({ ...rpcQuery('wallpaper.getOverrides', { path }), enabled: !!path })
useMutation({ ...rpcMutation('settings.update'), onSuccess: () => invalidate('settings.get') })
queryClient.getQueryData(rpcQuery('display.list').queryKey)
useRpcStream('invalidation.onInvalidate', undefined, (key) => ...)
```

A query key is `[tag]` or `[tag, input]`, so the invalidation keys the main process sends (`'wallpaper.getWallpapers'`, `'display.list'`, ...) are already query keys. Playback events still refresh `wallpaper.getActiveWallpaper` and `playlist.active` together.

### Validation

Route input moves from Zod to Effect Schema. Literal lists come from `src/shared/contracts` (`THEME_OPTIONS`, `SCALING_OPTIONS`, ...), as before. `engineOverridesSchema` becomes the Effect Schema `EngineOverrides` in `src/shared/contracts/wallpaper.ts`; the playlist editor form uses it through `Schema.toStandardSchemaV1`. Zod stays for the forms and parsers that never cross the wire.

### Errors

A procedure with a known failure declares it as a `Schema.TaggedError` class, and the UI gets that class back. Today that is `remote.*`, which fails with `RemoteUnavailable` when a remote cannot be reached or is not built yet (it was `PRECONDITION_FAILED`). Results that already carry `{ success: false, error }` keep doing so. Anything else, such as a service that throws, is a defect: the call fails with the defect's message and the server keeps running (`disableFatalDefects`), as a thrown tRPC procedure did.

### The CLI and remotes call the same group in process

Nothing about a procedure is tied to a transport. Code in the main process, the CLI (JAG-90) or a test calls `inProcessCaller(AppRpcs, AppHandlers)` (`src/main/rpc/client.ts`), which wraps `RpcTest.makeClient`. It calls the same handlers with no serialization, and answers each call with an Effect that needs what the handlers use; tests take the promise version in `#test/helpers/rpc`, which runs it on a runtime (ADR 0015). A standalone CLI process can instead use `RpcClient.layerProtocolSocket` against a Unix socket fed to `acceptSocket`.

### Porting a tRPC route

For the branches still on tRPC:

1. **Definition** in `src/shared/rpc/<domain>.ts`: `Rpc.make('<domain>.<name>', { payload, success, error })`, added to that domain's `RpcGroup`. The tag is the old tRPC path (`'playlist.start'`).
   - `.input(z.object({ a: z.string() }))` → `payload: { a: Schema.String }`. `.optional()` fields → `Schema.optional(...)`. A whole-input `.optional()` → every field optional, and callers pass `{}`.
   - `z.enum(X.map((o) => o.value))` → `Schema.Literals(X.map((o) => o.value))`. `.min/.max` → `.check(Schema.isGreaterThanOrEqualTo(n))` and friends. `.nullable()` → `Schema.NullOr`.
   - Output → `success: contract<SharedType>()`, or a `Schema.Struct` for a small inline shape like `{ success: Schema.Boolean }`.
   - `.subscription(observable(...))` → `stream: true` with `success` as the element schema.
   - A `TRPCError` → a `Schema.TaggedError` class in `src/shared/rpc/schema.ts` and `error:` on the procedure.
   - Arrays that land in a mutable shared type → `Schema.mutable(Schema.Array(...))`.
2. **Handler** in `src/main/rpc/routes/<domain>.ts`, inside `<Domain>Rpcs.toLayer({ ... })`: `'<domain>.<name>': (input) => Effect.promise(() => service.call(input))`. Keep the route thin, as CONTRIBUTING says. Add the layer to `AppHandlers` in `src/main/rpc/server.ts` if it is a new domain.
3. **UI**: `trpc.a.b.useQuery(input, opts)` → `useQuery({ ...rpcQuery('a.b', input), ...opts })`; `trpc.a.b.useMutation(opts)` → `useMutation({ ...rpcMutation('a.b'), ...opts })`; `utils.a.b.invalidate(input)` → `invalidate('a.b', input)`; `utils.a.b.getData/setData(input)` → `queryClient.getQueryData/setQueryData(rpcQuery('a.b', input).queryKey)`; `trpc.a.b.useSubscription(input, { onData })` → `useRpcStream('a.b', input, onData)`.
4. **Tests**: `const call = inProcessCaller(<Domain>Rpcs, <Domain>Handlers)`, then `caller.start(input)` becomes `call('<domain>.start', input)`, as `src/main/rpc/routes/*.test.ts` do. A procedure whose whole input was optional now takes `{}`.

## Why

- **One schema per call, end to end.** Input, output and failures are on the procedure; the client and server both read them.
- **Typed failures.** The UI matches `RemoteUnavailable` by tag instead of a status code.
- **Any caller.** The group does not know about Electron. The window, the browser tab, tests and the CLI call it the same way.
- **Effect all the way down.** Handlers are Effects and streams are Effect streams, the same model as the services moving to Effect.

## What we gave up

- **A hand-made adapter.** The port-as-socket wrapper is ours to keep working. It is small and both transports exercise the server side of it.
- **Unchecked output.** `contract<T>()` trusts the main process, as tRPC did. A wrong shape is caught by the TypeScript types, not at run time, until the shared types become schemas.
- **tRPC's nested proxy.** Call sites name procedures by string tag (`'settings.get'`) instead of `trpc.settings.get`. The tags are checked, so a typo fails the type check.
- **Effect in the UI bundle.** The client pulls in `effect`, which the main process already needs.

## Rejected

- **Keep tRPC and call services through Effect underneath.** The UI would keep untyped errors, and the CLI and remotes would still have no in-process client.
- **Hand-written `RpcServer.Protocol` over `ipcMain` / `ipcRenderer`.** Own framing, client ids and disconnects, where the socket protocol already has them.
- **`MessagePort` with structured clone and a custom protocol**, as Effect's worker protocol does. Faster in theory, but a second protocol beside the WebSocket one, and the two transports would encode values differently.
- **An Effect Schema for every output type now.** Redefines every shared type. Done type by type as the contracts move to Effect Schema.
- **One React hook per procedure.** Four generic helpers do it.
