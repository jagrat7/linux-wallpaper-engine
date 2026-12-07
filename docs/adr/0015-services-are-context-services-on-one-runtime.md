# 15. Main-process services are Effect `Context.Service`s, built by layers on one runtime

Status: accepted, 2026-12-07. Replaces how ADRs 0003, 0004, 0005 and 0009 declare their services (module singletons, `I*Service` interfaces); what each service does is unchanged.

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
- **A member that does I/O returns an Effect.** A member that returned a Promise now returns an Effect; one whose Promise could reject fails with an `Error` (`fromPromise` in `src/main/utils/effect.ts`). Synchronous reads of in-memory state (`supervisor.screens()`, `settings.settingsToArgs`) stay plain functions. Code inside a service that is still written with promises calls another service with `Effect.runPromise(other.member(...))`; it can move to `Effect.gen` service by service.
- **Drivers are classes the parent's layer builds.** Renderers, providers and remotes are no longer module singletons: `RendererService`, `ProviderService` and `RemoteService` construct them with the services they need (`RendererDeps`, the provider constructors' arguments).
- **One runtime.** `src/main/runtime.ts` composes every layer into `AppLayer`, and `makeAppRuntime()` builds a `ManagedRuntime`. Main builds one at launch; the RPC server runs on it (`startRpcServer(runtime)`), the handlers are `Rpcs.toLayer(Effect.gen(...))` that yield their services, and Electron's event handlers reach a service with `serviceOf(runtime, Tag)`. Quitting disposes it, which runs each layer's finalizers (the system theme watcher, the remotes).
- **The provider no longer depends on the supervisor or the renderer.** It detects renderers with the static `RendererService.detectWith({ backend, settings })`, and `readCatalog` takes `wallpaperEngineShowing`, which the `wallpaper.getWallpapers` handler reads from the supervisor. That breaks the cycle without a lazy import.
- **Tests build a runtime per launch.** `bootApp` makes a runtime (`makeAppRuntime`) and opens the database; `app.service(Tag)` and `app.run(effect)` replace `app.load(name)`. Tags are found by key, so a tag a test imports finds the runtime's service.

The `local/service-file-shape` lint rule is unchanged in what it allows: a service's public file holds one class, here the `Context.Service`.

## Consequences

- The `I*Service` interfaces (`backend.interface.ts`, `playlist.interface.ts`, `renderer.interface.ts`, `supervisor.interface.ts`, `IRemoteService`, `IProviderService`) are gone: the shape is the class's type parameter, and callers name it as `XService['Service']`.
- The ADRs that show `xService` singletons or `I*Service` interfaces describe the design of their time; the names in them map to `XService` and its `Service` type.
- Much of each service's body is still promise code behind an Effect member. Moving it into `Effect.gen`, and failing with tagged errors instead of `Error`, can happen one service at a time without changing callers.
