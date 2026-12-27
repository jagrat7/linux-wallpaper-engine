# 8. There is no wallpaper service: providers hold the library, the supervisor shows it

Status: accepted, 2026-11-30. Amends ADRs 0001, 0002, 0003 and 0005. Issues: JAG-72, JAG-253.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

ADRs 0001 to 0004 gave providers, renderers, the supervisor and remotes their interfaces, and left the wallpaper service in the middle without deciding what it was for. It ended up with two unrelated jobs, the library and the screens, and it kept the app tied to one backend:

- It built every screen item with the folder and every setting fixed at apply time, as Wallpaper Engine options. An image from another provider could not be applied through it.
- Because items held settings, something had to rebuild every item on each settings change and at launch. That was the wallpaper service.
- The Wallpaper Engine renderer called back up into it for overrides, through a lazy import that hid an import cycle.
- Refresh and the debug log both went through `diagnose`, a member with no one meaning.

## Decision

The wallpaper service is deleted. What every provider needs lives with the providers, what changes the screens lives in the supervisor, what depends on one backend lives in its renderer, and the RPC handlers only join them.

### A screen item names its wallpaper by id, and nothing else

```ts
// packages/contracts/src/wallpaper.ts

export type ScreenItem = {
  kind: 'wallpaper-engine'
  wallpaperId: WallpaperKey
  /** The id of the playlist the screen plays, if any. */
  playlistId?: string
}
```

The renderer finds the folder in the library, and reads the settings and the wallpaper's overrides, each time it starts. So a change of settings or overrides needs no new item, only a restart.

`screen_state.options` is written as `{}` and never read. Rows an older version saved start from their wallpaper id like any other.

### Providers: the library and what it holds on each wallpaper

`IProvider` keeps its four members and still only reads the disk. What they share is beside them in `src/main/services/providers/`:

```ts
// provider.ts, the folder's public file: methods of `providerService`

/** The library by title, from the database, which every provider's scan reconciles. */
readLibrary(options?: { settled?: boolean }): Promise<Wallpaper[]>
/** Every provider starts a fresh scan. Does not wait; the next read does. */
refreshLibrary(): void
/** The library, and every provider with its status, wallpaper count and backends. */
readCatalog(): Promise<Catalog>

/** Kind, folder, whether the files are there, title and thumbnail, by id. Never scans. */
findWallpapers(ids: readonly WallpaperKey[]): Promise<SavedWallpaper[]>
/** The wallpaper in a folder, by id and kind; a Steam folder no scan has saved gets its row. */
claimWallpaper(folder: string): Promise<{ id: WallpaperKey; kind: WallpaperKind } | null>
stampApplied(id: WallpaperKey): Promise<void>
readOverrides(id: WallpaperKey): Promise<WallpaperOverrides>
saveOverrides(id: WallpaperKey, overrides: WallpaperOverrides): Promise<void>
```

`provider.sql.ts` owns the `wallpapers` and `wallpaper_overrides` tables. The reconcile, its rules and its tests moved from the wallpaper service unchanged.

### Supervisor: everything that changes the screens

Still `dispatch`, `screens` and `shutdown`. Three things were added:

- **`restart`**, a new command kind: start every screen again with what it shows, as a `show` with `replace`. The launch uses it to bring back the last run's screens. A change of settings or overrides uses it to apply them. Screens showing the same thing with the same paused mark share one start, so each screen keeps its pause.
- **It works out which screens a command means.** A placement that names no screens goes on every connected screen. In window mode the one window (`WINDOW_SCREEN`, now in the contracts) stands in for whatever is named, in `show` and in `stop`; `restart` moves everything into the window, and clears it when window mode is off.
- **It announces every change**: `wallpaper.applied` after `show` and `restart`, `wallpaper.stopped`, `wallpaper.paused` and `wallpaper.resumed`. It already announced a backend that died.

### Renderer: what depends on the backend

The Wallpaper Engine renderer builds its options from the settings at start (`startOptions`), reads the overrides from the providers, and finds the folder by id. When the library has no folder for the id, or the saved one is gone, it scans the library once and looks again. A playlist that is gone shows the wallpaper it started on. The debug log was already the renderers'; the handler reads it through `rendererService.debugLog`.

### RPC handlers: the glue that belongs to neither

Three jobs need both the library and the screens, so they sit in `src/main/rpc/routes/`:

- **Apply**: the UI names a wallpaper by its folder. The handler claims its id, asks the supervisor to show it, and stamps it on success.
- **Random**: reads the library, leaves out what the screens show, picks one, shows it.
- **Active screens**: joins `screens()` with `findWallpapers` for titles and thumbnails.

The tray calls the same handlers in process (ADR 0007), so it has no code of its own for these.

## Why

- **One place per question.** "What do we have" is the providers. "What is showing" is the supervisor. "How does this backend start" is the renderer.
- **The item no longer knows a backend.** An image item will be an id and a kind, and the image renderer will read what it needs.
- **Restart is one command, not a builder.** Reapply and restore were about 150 lines that rebuilt items; with nothing in the item to rebuild, they are `restartPlacements`, a grouping.
- **No cycle.** Renderers read the providers; providers read nobody above them.
- **AGENTS.md.** One new kind on an existing action, and no new service.

## What we gave up

- **Routes are not pure pass-throughs.** Apply, random and active screens hold a few lines of logic each.
- **The supervisor reads two settings-level facts**, window mode and the connected screens. It still knows no backend.
- **Every start reads the database.** A start costs one lookup for the folder and one for the overrides.
- **Settings an apply passed are gone.** `wallpaper.setWallpaper` takes a folder and a screen. Nothing in the UI sent the others (`fps`, `volume`, ...), and they were overwritten on the next reapply anyway.
- **Screens kept without a backend are hidden from launch on.** The active list shows only live screens, so for the moment between launch and the first backend starting it is empty. The wallpaper service showed the saved screens during that moment.
- **A playlist's screens keep the wallpaper they started on as their item.** A restart no longer picks the playlist's first installed wallpaper again; the runner still starts from it.

## Rejected

- **A library service beside the supervisor.** Half the wallpaper service under a new name, and one more thing between the UI and the providers.
- **Each provider saves its own scan.** The reconcile is the same for every provider and its ordering rules took several reviews to get right. It stays in one place.
- **Keeping the options in the item and rebuilding them in the handlers.** The handlers would need to know each backend's options.
- **Window mode in the renderer alone.** The supervisor tracks sessions by screen, so it has to know that named screens mean the window.
- **A utils module for apply, random and active.** The handlers are already the one entry for the UI, the tray and the CLI.

## Still open

- **The UI still names a wallpaper by its folder** in `wallpaper.setWallpaper` and reads `backgroundId` from the active list. It should pass and read ids, which removes `claimWallpaper` from the apply path for everything but a Workshop folder no scan has saved.
- **Native playlists (ADR 0006, JAG-74)** were written against the wallpaper service, which stopped a screen's rotation on a manual apply and paused the clock with the backend. With no go-between, the rotation service has to follow the supervisor's announcements, or the handlers have to tell it. Decided when that work is rebased onto this.
- **`show` has seven rules now.** ADR 0003 already says it may need splitting.

## Build order

- This change: all of it. Work in progress on `wallpaperX` is rebased onto it.
