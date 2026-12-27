# 2. The renderer starts the backend and returns a session

Status: accepted, 2026-11-28; amended 2026-11-29 by ADR 0005's screen-state step, which names a screen's wallpaper and playlist by id. Issues: JAG-72, JAG-199, JAG-73, JAG-77. Amended 2026-11-30 by ADR 0008: a screen item holds only ids, and the renderer finds the folder, settings and overrides when it starts. Amended 2026-12-24, after ADR 0015: `start`, `clear` and a session's `stop`, `pause` and `resume` are Effects, a failed start is one of four tagged errors (`MissingBackend`, `UnusableBackend`, `ExitedEarly`, `StartFailed`) that carry the `reason` below, and a backend a start spawns is a resource of the start, so it dies when the start fails or is interrupted.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

Today the wallpaper service builds the `linux-wallpaperengine` command line, and the supervisor starts, freezes and kills the process. Both know about one backend only.

We are adding more backends. The likely image backend, awww, is a daemon plus a one-shot command, so it has no process per screen. We needed to decide what a renderer hands back: a description of what to run, or something that is already running.

## Decision

A renderer starts its backend itself and returns a session. The session carries the functions that control it. The supervisor tracks sessions and never touches a process.

```ts
// src/shared/contracts/wallpaper.ts

/** What a wallpaper file is. Decides which renderer shows it. */
export type WallpaperKind = 'wallpaper-engine' | 'image' | 'video'

/**
 * What one screen shows. Says what it is, never which renderer. Names its
 * wallpaper by id, even when it plays a playlist: then the wallpaper the
 * playlist started on. `options.backgroundId` is that wallpaper's folder.
 */
export type ScreenItem = {
  kind: 'wallpaper-engine'
  wallpaperId: WallpaperKey
  options: ApplyWallpaperOptions
  playlistId?: string
}

/** One backend run's command and output. Moved here from wallpaper.types.ts. */
export interface DebugInfo {
  command: string
  logs: string[]
}
```

```ts
// packages/contracts/src/renderer.ts

export type StartFailureReason = 'missing-backend' | 'exited-early' | 'failed'

export type StartResult =
  | { ok: true; sessions: RenderSession[] }
  | { ok: false; reason: StartFailureReason; message?: string }

/** One running backend, with the functions that control it. */
export interface RenderSession {
  readonly screens: readonly string[]
  /** Stops the backend and resolves once it has exited, or after a bounded wait if it lingers. `onExit` is never called for it afterwards. */
  stop(): Promise<void>
  /** Both missing when the backend cannot pause. False if it could not be reached. */
  pause?(): Promise<boolean>
  resume?(): Promise<boolean>
}
```

```ts
// packages/contracts/src/renderer.ts

/** How wallpapers of one or more kinds are shown with one backend. */
export interface IRenderer {
  /** The wallpaper kinds this renderer can show. */
  readonly kinds: readonly WallpaperKind[]

  /**
   * Start showing `item` on `screens`. Never rejects for an expected failure.
   * Starts all the screens or none, and each screen ends up in exactly one session.
   * Checks that its programs are installed before anything else.
   * `onExit` is called if a backend dies by itself, with the screens it drew.
   * It is never called when `start` returns `ok: false`, nor after `stop()` or `shutdown()`.
   */
  start(request: {
    screens: string[]
    item: ScreenItem
    onExit(screens: readonly string[]): void
  }): Promise<StartResult>

  /**
   * Kill a backend that an earlier run left showing `item` on `screens`, such as after a crash.
   * `item` is what the screen showed before, which is how a windowed backend is found.
   * Does nothing if none is running.
   */
  clear(request: { screens: string[]; item: ScreenItem }): Promise<void>

  /** Synchronous. Stops everything this renderer started. For app quit. */
  shutdown(): void
}
```

```ts
// src/main/services/renderers/renderer.utils.ts; outside the folder, `rendererService.debugLog`

/** The debug log every renderer writes to. One entry per screen; a new run replaces it. */
export const debugLog: {
  /** Begin a run's entry, in debug mode only. Returns the function that adds a line, or nothing outside debug mode. */
  open(screen: string, command: string): ((line: string) => void) | undefined
  read(screen: string): DebugInfo | undefined
  clear(screen: string): void
}
```

Rules a caller can rely on:

- A renderer says what it can show in `kinds`. It never chooses itself; the supervisor picks (see ADR 0003).
- A renderer only receives items of the kinds it lists.
- `start` does not kill leftovers. The supervisor calls `clear` first, with the screen's old item, or the new one when the screen showed nothing.
- `clear` is only for screens no session of that renderer draws. The Wallpaper Engine renderer finds a backend by its command line, so it would kill a live one on the same screen too.
- `stop()` resolves once the backend has exited, so a new session can take its screens at once. A process that SIGKILL has not ended within two seconds, such as one stuck in the kernel, is waited on no longer, so one stuck backend cannot hold up every command behind it. `clear` waits a moment after killing anything.
- Screen `'default'` is the one window that window mode draws in. The Wallpaper Engine renderer gives it no `--screen-root`.
- `shutdown()` finishes before it returns.
- In JAG-199 only wallpapers get the early-exit check, not playlists, as today.

## Why

- **Any backend fits.** A process, a daemon or a one-shot command all look like a session from outside.
- **The supervisor knows no backend.** Backend output, the command line and the compatibility check on a running backend all stay inside the renderer.
- **The wallpaper kind is the link.** Wallhaven, the index catalogs and local folders all give images, so they share one renderer.
- **Failures are typed.** The UI reads `reason`. It no longer compares error text to find a missing backend.
- **No missed exits.** The listener is handed to `start`, so a backend that dies at once is still reported.
- **One debug log.** Every renderer writes to the same log, so Clear works as today and two renderers cannot hide each other's output.

## What we gave up

- **Thin functions for process backends.** `stop`, `pause` and `resume` are one signal each for a process. They exist so a backend with no process can be controlled the same way.
- **The process code moves.** Freezing, killing and crash clean-up leave the supervisor for one shared helper that every process-based renderer uses.
- **A renderer can now leak a process.** Each renderer must stop its own in `shutdown()`.
- **The compatibility scan is a second way in.** It calls `probe` on the Wallpaper Engine renderer, which is not on `IRenderer`, since only that backend can be scanned. The renderer imports the compatibility service to check running backends, so the scan cannot import the renderer back: the `wallpaper.scanAll` handler hands `probe` to `scanAll`. `probe` resolves nothing when the app quits mid-probe, so a quit marks nothing broken.
- **A playlist's command line still comes from the playlist runner.** The renderer starts a playlist item through `playlistService.startProcess`, as the app does today, so it depends on the playlist service until app-owned playlists replace `--playlist`.
- **The debug log is shared state in a utils file.**

## Rejected

- **The renderer returns a plan and the supervisor runs it.** For awww the supervisor would have to learn daemons and one-shot commands.
- **A driver that creates an adapter, as T3 Code does.** No renderer comes in many copies.
- **The renderer as part of the provider.** Three providers would carry the same image code.
- **Picking the renderer from `type`.** `type` is the UI filter. A Wallpaper Engine video project and a bare MP4 are both `video` there.
- **`reattach`, returning sessions for leftover backends.** The app never takes back control of a leftover; it kills it. `clear` does that with no made-up session.
- **Killing leftovers inside `start`.** It misses screens that are not started again, and a windowed backend can only be found by its old item.
- **Output and exit events passed up to the supervisor.** The supervisor only forwarded them.
- **`debug(screen)` on the renderer.** Each renderer would repeat the log, and one renderer's old log could hide another's.
- **`id`, `label` and `binaries` on the renderer.** Nothing reads them yet. When Settings → Providers (JAG-195) needed the backend a provider requires, it went to `KIND_BACKENDS` in the shared contracts instead, so it can name a backend before its renderer exists; the Wallpaper Engine renderer reads its command from there too.

## Still open

- Only one renderer exists until JAG-73, so the list of sessions and the optional `pause` and `resume` are unproven. awww has not been run against `start`, `clear` and `stop`.
- Nothing shows a plain video file yet.
- A way to swap what a session shows without stopping it, and a `canPause` mark for the UI, arrive with the image renderer.

## Build order

- JAG-199: `WallpaperKind`, `ScreenItem`, the Wallpaper Engine renderer, the shared process helper and the debug log.
- JAG-73: the image renderer.
