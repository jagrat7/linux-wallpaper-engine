# 3. The supervisor takes commands and picks the renderer

Status: accepted, 2026-11-28; amended 2026-11-29 by ADR 0005's screen-state step, which moves the saved screens into `screen_state`. Issues: JAG-72, JAG-199, JAG-77. Amended 2026-11-30 by ADR 0008: the supervisor gains `restart`, works out which screens a command means, and announces every change; the wallpaper service is gone. Amended 2026-12-24, after ADR 0015: `dispatch` returns an Effect. The queue is a one-permit semaphore, and each command runs in a fiber of the supervisor's own, so a caller that stops waiting does not cut it short; `shutdown` interrupts the running and waiting commands, which fail with `SupervisorQuitting`. One fiber writes the saves, in the order they were asked for. Amended by ADR 0006: `restart` takes placements of its own (`instead`), which the rotation service sends at launch, and `show` lost `replace`, which only `restart` needs.

## Context

Today the supervisor has nine members and owns every process. The wallpaper service drives it step by step: stop, regroup the screens that shared a backend, start, pause again. With the renderer now owning the backend (ADR 0002), we needed to decide what is left for the supervisor and how callers talk to it.

## Decision

The supervisor has one action that takes a command, one read, and `shutdown`. It picks the renderer for each item.

```ts
// packages/contracts/src/supervisor.ts

export interface Placement {
  screens: string[]
  item: ScreenItem
  /** Left out keeps the screen's paused mark, as reapply and restore need. */
  paused?: boolean
}

export interface ScreenState {
  item: ScreenItem
  paused: boolean
  /** False when the screen has no session: read back from the database, or kept after a missing backend. */
  live: boolean
}

/** A list, or a function that builds the list inside the queue from the screens as they are then. */
export type Placements =
  | Placement[]
  | ((current: ReadonlyMap<string, ScreenState>) => Promise<Placement[]>)

export type SupervisorCommand =
  /**
   * Put items on screens, replacing what is there.
   * The rest of a stopped session restarts together, as one start, with its own item.
   * A new session on a screen marked paused is paused again.
   * A screen whose start fails is forgotten, except on `missing-backend`, where it keeps what it showed before, saved and not live.
   * With `replace`, every screen that was not placed is cleared and forgotten. Restore and reapply use it.
   * If a start in the same command finds the backend missing, those screens stay saved and not live.
   */
  | { kind: 'show'; placements: Placements; replace?: boolean }
  /**
   * Clear screens. All screens when `screens` is left out.
   * A screen that is not live is cleared through its renderer's `clear`.
   * The rest of a stopped session restarts as in `show`.
   */
  | { kind: 'stop'; screens?: string[] }
  /** A screen that is not live goes in `failed`. */
  | { kind: 'pause'; screens?: string[] }
  | { kind: 'resume'; screens?: string[] }

export interface SupervisorResults {
  show: {
    shown: string[]
    /** Starts that failed, including a restart of the rest of a stopped session. */
    failed: { screens: string[]; reason: StartFailureReason; message?: string }[]
    /** Screens that started but could not be paused again. They are marked not paused. */
    pauseFailed: string[]
  }
  stop: { stopped: string[] }
  pause: { changed: string[]; failed: string[] }
  resume: { changed: string[]; failed: string[] }
}
```

```ts
// src/main/services/supervisor/supervisor.interface.ts

/** Tracks every session, remembers what each screen shows, and picks the renderer for each item. Knows no backend. */
export interface ISupervisorService {
  /**
   * Commands run one at a time, in order. Rejects once the app is quitting.
   * A start refused because the app is quitting never forgets a screen.
   * When a backend dies by itself, its screens are forgotten and `wallpaper.stopped` is announced.
   */
  dispatch<K extends SupervisorCommand['kind']>(
    command: Extract<SupervisorCommand, { kind: K }>,
  ): Promise<SupervisorResults[K]>

  /**
   * What each screen shows right now. Answers at once. The screens saved by the
   * last run are read before the first command, so it is empty until then.
   */
  screens(): ReadonlyMap<string, ScreenState>

  /** Synchronous. Refuses new work, tells every renderer to stop, and keeps the saved screens for next launch. */
  shutdown(): void
}
```

```ts
// src/main/services/supervisor/supervisor.utils.ts

/** Which renderer shows this item: renderer `id`, when it draws the item's kind. Only the supervisor decides. */
export const pickRenderer = (item: ScreenItem, id: RendererId | undefined): IRenderer | undefined
```

Rules:

- The supervisor saves the screens in `screen_state` (ADR 0005), one row per screen, after every command that changed them, and when a backend dies by itself. Saves run one after another, and a command answers once its save has landed.
- The saved screens are read inside the queue, before the first command runs, because the database answers only once it is open. A `restart` places the screens as the queue sees them, so it brings them back even though `screens()` was empty when it was sent. At launch the rotation service sends it (ADR 0006), with each rotating screen's item in `instead`.
- A screen names its wallpaper and its playlist by id. A screen whose wallpaper has no row in `wallpapers` cannot be saved and is left out, logged; the supervisor writes no `wallpapers` row itself. A playlist that is gone is saved as none.
- When the saved screens cannot be read, as when the database cannot be opened, screens still show, and nothing is saved for the rest of the run, so a save cannot replace what the next launch would restore.
- If no renderer can show an item, `show` reports its screens in `failed`.
- A screen named in two placements goes to the later one.
- A placed screen with no session is cleared before it starts, for a backend a crash left there, by the item it saved and by its new item (since ADR 0006). A crash after a start but before its save leaves the new item running, and the window-mode screen finds a backend only by the wallpaper it shows. Today's `stop` did the same by command line.
- Screens that share a session pause as one. A new session is paused again if any of its screens is marked paused.
- Nothing is saved once the app is quitting.

## Why

- **Small.** Three members replace nine. It follows the AGENTS.md rule of one action with kinds and one snapshot read.
- **The caller stops driving.** Regrouping, pausing again and forgetting failed screens used to be steps in the wallpaper service. They are now inside `show` and `stop`.
- **One queue.** A reapply reads the screens and starts backends as one queued job, through the function form of `placements`.
- **The supervisor picks the renderer.** The choice will depend on the desktop and on what is installed, for example awww does not work on GNOME. That is about screens and the machine, not one backend.
- **Stop, pause and resume are not copies of the session's.** The supervisor's take screens, restart what shared a session, keep the paused marks and save. The session's act on one backend.

## What we gave up

- **`show` is heavy.** A caller must know its five rules.
- **A hidden link to the app's events.** The supervisor announces `wallpaper.stopped` itself. The types do not show it.
- **A function inside a command.** `placements` can be a function, so a command is not plain data.

## Rejected

- **Named methods, as T3 Code's session manager has.** One method per case, against AGENTS.md.
- **`set(patch)` with the wanted state.** Could not report why a screen failed.
- **`reconcile`, today's `prune`.** `show` with `replace` clears screens that are not shown again, and a failed start is forgotten at once.
- **`subscribe`.** Its one listener only passed the news on.
- **`debug` on each screen's state.** The debug log belongs to the renderers.
- **Forgetting a screen when the backend is missing.** A launch before the backend is on the path would erase every saved wallpaper.
- **A second queue in the wallpaper service.** Two queues for one job.
- **The renderer picker in the renderers folder.** Only the supervisor calls it.

## Still open

- `show` may need splitting if its rules keep growing.

## Build order

- JAG-199: all of it, with the Wallpaper Engine renderer as the only renderer.
