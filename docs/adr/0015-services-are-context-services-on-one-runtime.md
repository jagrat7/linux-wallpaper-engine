# 15. Main-process services are Effect `Context.Service`s, built by layers on one runtime

Status: accepted, 2026-12-07. Replaces how ADRs 0003, 0004, 0005 and 0009 declare their services (module singletons, `I*Service` interfaces); what each service does is unchanged.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

Every main-process service was a module singleton: a plain object (`export const settingsService = { ... } satisfies ISettingsService`) or a class with its one instance (`export const supervisorService = new SupervisorService()`). A service reached another by importing its instance. Three things followed:

- **Dependencies were hidden.** What a service used showed only in its imports, and a cycle (provider → supervisor → renderer → provider) was resolved by import order.
- **Tests booted the app by reloading modules.** `bootApp` called `vi.resetModules()` so each test got fresh singletons, and reached them with `app.load('supervisor')`.
- **The RPC handlers and main reached services by import**, while the RPC server itself already ran on Effect.

T3 Code declares its services as `Context.Service` classes provided by `Layer`s, and the app already depends on Effect 4 for SQL and RPC.

## Decision

Each service in `src/main/services/` is a `Context.Service` class. Its shape is written inline, with jsdoc on each member, and its implementation is a `static readonly layer`:

```ts
export class SettingsService extends Context.Service<
  SettingsService,
  {
    /** The saved settings, with defaults for what was never saved. */
    readonly loadSettings: Effect.Effect<AppSettings>
    // ...
  }
>()('wallpaperx/SettingsService') {
  static readonly layer = Layer.effect(
    SettingsService,
    Effect.gen(function* () {
      const store = yield* StoreService
      return SettingsService.of({ /* ... */ })
    }),
  )
}
```

- **A layer yields what it needs.** The dependencies are the `yield*`s at the top of the layer, and state lives in the layer's closure, so each runtime has its own.
- **A member that does I/O returns an Effect.** A member that returned a Promise now returns an Effect; one whose Promise could reject fails with an `Error` (`fromPromise` in `src/main/utils/effect.ts`). Synchronous reads of in-memory state (`supervisor.screens()`, `settings.settingsToArgs`) stay plain functions. Code inside a service never runs another service's Effect: it `yield*`s it, and promise code is wrapped with `fromPromise` around the part that is a promise (see *Effects run at the edges* below).
- **Drivers are classes the parent's layer builds.** Renderers, providers and remotes are no longer module singletons: `RendererService`, `ProviderService` and `RemoteService` construct them with the services they need (`RendererDeps`, the provider constructors' arguments).
- **One runtime.** `src/main/runtime.ts` composes every layer into `AppLayer`, and `makeAppRuntime()` builds a `ManagedRuntime`. Main builds one at launch; the RPC server runs on it (`startRpcServer(runtime)`), the handlers are `Rpcs.toLayer(Effect.gen(...))` that yield their services, and Electron's event handlers reach a service with `serviceOf(runtime, Tag)`. Quitting disposes it, which interrupts every fiber it started and then runs each layer's finalizers (see *Effects run at the edges* below).
- **The provider no longer depends on the supervisor or the renderer.** It detects renderers with the static `RendererService.detectWith({ backend, settings })`, and `readCatalog` takes `wallpaperEngineShowing`, which the `wallpaper.getWallpapers` handler reads from the supervisor. That breaks the cycle without a lazy import.
- **Tests build a runtime per launch.** `bootApp` makes a runtime (`makeAppRuntime`) and opens the database; `app.service(Tag)` and `app.run(effect)` replace `app.load(name)`. Tags are found by key, so a tag a test imports finds the runtime's service.

The `local/service-file-shape` lint rule is unchanged in what it allows: a service's public file holds one class, here the `Context.Service`.

### Logging, errors, config and time

Added 2026-12-24, as the app shell moved onto Effect.

- **Logs go through `Effect.log*`**, at a level (`logInfo`, `logWarning`, `logError`). The runtime's `Platform` layer (`src/main/runtime.ts`) replaces Effect's default logger with the one in `src/main/utils/logger.ts`: `[time] LEVEL message`, Info and Debug on stdout and Warn and Error on stderr, where `console.log` and `console.error` wrote them. A message's parts reach the console as they are, so an Error prints with its stack, and a `Cause` passed as a part prints as one. Only an effect run on the runtime reaches this logger: one run with `Effect.runPromise` logs through Effect's default logger instead, so code that logs runs on the runtime (`yield*` it, or `runtime.run*` from an Electron callback). Work nothing waits on, such as what main starts from an Electron event, logs how it failed with `logFailures(message)` from `src/main/utils/effect.ts`.
- **Expected failures are tagged errors.** A service fails with a `Data.TaggedError` from a file beside it (`updater.errors.ts`), or a `Schema.TaggedError` when the error crosses RPC (`src/shared/rpc/schema.ts`), and callers handle it by tag (`Effect.catchTag`). What a caller can't act on, a bug or a broken invariant, is a defect (`Effect.orDie`).
- **Environment variables are `Config`**, declared in `src/main/utils/config.ts` and read where a layer is built (`yield* appImageFile`). The runtime's ConfigProvider reads `process.env` as it is when a config is read, so each test machine's variables reach the runtime built on it; Effect's default provider keeps the first environment it read. A test passes other values through `bootApp(env, { layer: ConfigProvider.layer(...) })`.
- **Events go through a `PubSub`.** `InvalidationService.emit` publishes synchronously, and `subscribe` is a `Stream` (`Stream.fromPubSub`), which the invalidation route returns and the tray runs. A fiber waiting on it gets each key as it is emitted.
- **Watches and retries are fibers in a scope, and their time is the `Clock`.** The system theme's watch is forked into its layer's scope on the first read, so disposing the runtime stops it; the tray's startup is a fiber the tray interrupts. Waits are a `Schedule` (`TRAY_STARTUP_RETRY`) or `Stream.debounce`, never `setTimeout`, so a test moves them with a `TestClock` (`docs/testing.md`).

### Effects run at the edges

Added 2026-12-26.

Small effects are composed into bigger ones, and an effect is run in as few places as possible: the edges, where code that is not written in Effect hands work to the runtime.

- **The edges are listed.** In the main process: Electron's callbacks in `src/main/main.ts` (app ready, building the tray, IPC, protocol handlers, screen events, quit), `src/main/runtime.ts` (`makeAppRuntime`, and `serviceOf` for those callbacks), launching the RPC server (`startRpcServer` in `src/main/rpc/server.ts`) and the dev-only browser gateway (`src/main/development/`). Outside the app: dev and build scripts (`scripts/`, `dev/`) and tests. Nowhere else runs `Effect.run*` or a runtime's `run*`, or makes a `ManagedRuntime`.
- **Inside, effects are composed.** A service member, a util and an RPC route return an Effect and their callers `yield*` it. A function a service is handed, such as a `show` command's placements, is an Effect too (`Placements` in `@wallpaperx/contracts/supervisor`), so the supervisor runs it inside its queue.
- **A callback API forks into a scope.** Where a Node or Electron callback has to start an effect (a backend's `exit`, a `fs.watch` error, a tray menu click), the code makes a `FiberSet.makeRuntime()` in its layer's or its own scope and forks with that. Its fibers run on the app's services and logger, and stop when the scope closes. A stream of events is a `Stream.callback`.
- **Quit is `runtime.dispose()`.** Each service cleans up in its own layer, with `Effect.addFinalizer` or a resource of the layer's scope: `RendererService` kills every backend its renderers started, `SupervisorService` refuses new commands, stops the renderers before it interrupts the queue and keeps the saved screens, the remotes' timers and downloads are fibers in `RemoteService`'s scope, the system theme's watch is a fiber in its layer's scope, and `DatabaseService` closes the file last, after every service that queries it. The tray is made in the runtime's own scope (`Scope.provide(runtime.scope)`), so it is destroyed first. Main's `will-quit` holds the quit until the dispose ends, for at most `DISPOSE_TIMEOUT_MS`, so the finalizers run before the process exits, and then ends it with `app.exit()`: Electron ignores a second `app.quit()` once `will-quit` was prevented.
- **The database is built in its layer's scope.** `openDatabase` builds the SQLite layer with `Layer.buildWithScope` in a scope under `DatabaseService`'s, not on a `ManagedRuntime` of its own, and a query runs with the context it gives (`Effect.provideContext`). Queries, migrations and imports therefore run on the app's runtime, with its logger and clock.
- **In-process calls are Effects.** `inProcessCaller(group, handlers)` (`src/main/rpc/client.ts`) answers each call with an Effect that needs what the handlers use; the tray forks it, and tests run it with the promise version in `#test/helpers/rpc`.
- **The renderer has one atom runtime.** `runtime` in `src/renderer/lib/rpc.ts` provides the RPC client and the `KeyValueStore` that `localStorageAtom` saves to. Components and hooks run nothing: they read and set atoms, and an action that calls procedures is a `runtime.fn` atom (`rpcAction`, `rpcMutation`). One function atom settles every overlapping writer with the same result, so where calls overlap and each caller needs its own answer (applying from a grid, importing textures), `rpcCalls` makes an atom per call and `useAtomCall` waits on that atom's result.
- **A lint rule holds it.** `local/effects-run-at-edges` (`dev/oxlint/rules/effects-run-at-edges.mjs`) reports `Effect.run*`, a runtime's `run*` (`runPromise`, `runFork`, `runSyncExitWith`, ...) and `ManagedRuntime.make` in any file outside its `allow` list in `vite.config.mts`. A new edge is added there only for code that is called from outside Effect and cannot take an Effect instead.

## Consequences

- The `I*Service` interfaces (`backend.interface.ts`, `playlist.interface.ts`, `renderer.interface.ts`, `supervisor.interface.ts`, `IRemoteService`, `IProviderService`) are gone: the shape is the class's type parameter, and callers name it as `XService['Service']`.
- The ADRs that show `xService` singletons or `I*Service` interfaces describe the design of their time; the names in them map to `XService` and its `Service` type.
- Much of each service's body is still promise code behind an Effect member. Moving it into `Effect.gen`, and failing with tagged errors instead of `Error`, can happen one service at a time without changing callers.
