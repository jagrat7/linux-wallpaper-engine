# 6. Playlist rotation runs on plain Effect fibers, with its deadlines saved in SQLite

Status: proposed, 2026-11-29; built and amended the same day by the native playlists branch, which decided what was left open (see "Decided while building"). The choice of plain Effect still awaits the user's confirmation. Issues: JAG-74, JAG-72. Builds on ADR 0002, 0003 and 0005.

## Context

Native playlists replace `linux-wallpaperengine --playlist` with rotation the app owns: for each screen, choose the next item, show it through the supervisor, wait, and switch again, surviving a crash without duplicate renderers or replayed switches. JAG-74 shortlisted two ways to build the timer and leaned towards the first:

1. XState with our own persistence in SQLite.
2. Effect workflows with a durable clock (`@effect/workflow`, `@effect/cluster`, 0.x).

Since then the main process started moving to Effect (ADR 0005) and `effect` 4.1.7 is installed. In Effect 4 there are no separate workflow packages: `effect/workflow` (`Workflow`, `Activity`, `DurableClock`) and `effect/cluster` (`SingleRunner`, `ClusterWorkflowEngine`, `SqlMessageStorage` with a SQLite dialect) ship inside `effect`. Every one of their modules is marked `@stability unstable` (627 tags), and the changelog from 4.0.4 to 4.1.7 lists about 70 fixes to workflows and the cluster, ten of them in 4.1.6.

We built [a prototype](https://github.com/jagrat7/linux-wallpaper-engine/blob/93f3c6f3af30696bf583f6346be6f15feea18803/dev/prototypes/playlist-scheduler/README.md), kept on draft PR #172 rather than in the app's tree. It built both, and a third option: plain Effect fibers with deadlines saved in SQLite. Each ran on the real `services/database` layer with a throwaway file and a fake renderer, a detached `sleep` that outlives the killed process as a real backend does. A harness killed each runner with SIGKILL at chosen moments.

| Case (raw output in `results/<candidate>/`) | XState + SQLite | Effect workflows | Plain Effect |
| -- | -- | -- | -- |
| Kill during the wait | Pass, 3 ms after the saved deadline | Pass, 282 ms late (clock polled every 500 ms) | Pass, 3 ms |
| Kill during the apply | Pass: same revision shown again, orphan killed | Pass | Pass |
| Restart after the deadline, 3 switches missed | Pass: one switch | Pass after a fix (below) | Pass: one switch |
| Playlist changed mid-switch | Pass: stale write refused | Pass: stale write refused | Pass: old fiber cancelled before it wrote |
| Changed, killed, stale timer fires after restart | Pass | Pass: the persisted clock fired and was ignored | Pass |
| Pause, kill while paused, resume, next, previous | Pass, 13 of 13 checks | Pass, 13 of 13 | Pass, 13 of 13 |
| More than one renderer per screen, sampled every 20 ms | Never | Never | Never |
| Rows stored per switch (`soak`) | 0 | 16, with no supported cleanup | 0 |
| Code for the runner | 269 lines | 225 lines | 154 lines |

The five crash cases ran three times per candidate, all passing (`summary.txt`, `summary.rounds-2-3.txt`); pause and soak ran once. After the fix, the workflow runner hit the "journal behind our row" path again in 2 of those runs and recovered both times.

What the prototype showed:

- **The crash safety came from the same place in all three.** One row per screen, a revision that every write raises, compare-and-set on that revision before any scheduled write, and killing leftover renderers before showing anything at launch. The library only supplies the wait and the control flow.
- **XState's own persistence does not survive a crash.** `getPersistedSnapshot()` keeps no pending `after` timer: a restored actor waiting for a switch never switched, and a restored apply ran its promise again ([`naive-restore.txt`](https://github.com/jagrat7/linux-wallpaper-engine/blob/93f3c6f3af30696bf583f6346be6f15feea18803/dev/prototypes/playlist-scheduler/results/xstate/naive-restore.txt)). The XState runner therefore never restores a snapshot. It builds each actor from the saved row, so XState is only in-memory control logic, and its promise actors cannot be cancelled when an event moves the machine on.
- **The durable clock does not remove our own recovery code.** The engine knows nothing about renderers, so restoring the screen and killing leftovers still needs the row. The workflow runner also has to:
  - kill leftover renderers before the engine's layer is built, because the engine resumes saved executions at once;
  - build the engine's `ManagedRuntime` explicitly, because a lazy one never resumed anything after a restart;
  - make every activity idempotent against our tables. Our row and the engine's journal commit separately: the first run lost rotation when the kill landed between them, the restarted activity found `waiting` and stopped ([`before-idempotent-activities.txt`](https://github.com/jagrat7/linux-wallpaper-engine/blob/93f3c6f3af30696bf583f6346be6f15feea18803/dev/prototypes/playlist-scheduler/results/workflow/restart-after-deadline.before-idempotent-activities.txt)). Pure-SQL activities need `ClusterSchema.WithTransaction`.
- **The durable clock is polled.** A due clock is a stored message found by a poll every `entityMessagePollInterval`, 10 s by default: a switch fired 9.6 s late with the default, 73–517 ms late at 500 ms, and the poll keeps running while nothing is due.
- **The workflow journal grows without bound.** Each switch stored 16 rows in `cluster_messages` and `cluster_replies`. `MessageRetention` says not to use it on workflow entities, so bounding history would mean deleting the engine's rows ourselves. The engine also creates its tables with its own migrator, outside `MIGRATIONS`.

## Decision

Playlist rotation is plain Effect: a rotation service with one fiber per screen in a `FiberMap`, waiting with `Effect.sleep` until the deadline saved in SQLite. It uses only stable modules (`Effect`, `FiberMap`, `Clock`, `Semaphore`, `Scope`).

**Rotation** is the new word for a playlist running on one screen (see GLOSSARY.md); "session" already means one running backend. The prototype's table is `playlist_sessions`; the real one is `playlist_rotations`.

Every session is one wallpaper on some screens. A playlist's item is a `ScreenItem` like any wallpaper, naming its playlist by `playlistId`; the supervisor picks its renderer by the item's kind (ADR 0003), so nothing here assumes Steam. Nothing passes `--playlist`, and the app never writes Steam's `config.json`.

### Rules

- **Save the switch, then show it.** Choosing the next item writes the row as `applying` with the new revision, in one transaction, before the supervisor is asked to show anything.
- **Every write raises the revision.** Each write reads the row and writes it again in one transaction (`changeRotation`). Scheduled work passes the revision it was scheduled under and is refused when the row has moved on. A user's command passes none, so it always wins.
- **One fiber per screen.** Commands run one at a time, under a semaphore. A command interrupts the screen's fiber, writes its row, shows, then starts the fiber again with `FiberMap.run`. Scheduled switches run in the fibers, outside the semaphore, guarded by the revision. `restore`, which places every screen at once, first stops every fiber and then re-reads the rows, so a switch a fiber saved just before is planned from, not overwritten by a stale copy; each rotation then waits again from its row. Each command runs on a fiber of the service's own scope and the caller only waits for it, so a caller that goes away, such as a window whose reload closes its RPC port and interrupts its requests (ADR 0007), cannot stop a switch after it cleared the old timer and before it armed the next; the routes' save-then-`reload` is uninterruptible for the same reason.
- **One rotation and one backend per screen.** Starting a playlist on several screens starts one rotation per screen and places each screen in its own placement, so a switch on one screen never restarts another. A random playlist gets its own order on each screen.
- **Recover from the row alone, never by replaying.** At launch each rotation is planned from its row (`planRecovery`):

  | Saved phase | At launch |
  | -- | -- |
  | `applying` | Show the saved item again, then wait a full interval |
  | `applying` with `due_at` still to come | A retry after a failed show: show nothing until it is due, then show the saved item |
  | `waiting`, deadline not reached | Show the current item, wait for the rest of the time |
  | `waiting`, deadline passed | Switch once to the next item. Missed switches are not replayed |
  | `paused` | Show the current item paused |

- **Kill leftovers before showing.** Launch places every screen in one `show` with `replace`. The supervisor clears a placed screen that has no session through its renderer's `clear` before starting it, by the item the screen saved and by the item placed there, so a backend a crash left there is killed once. Both are needed in window mode, where a backend is found only by the wallpaper it shows: a crash mid-switch leaves the new item's window running while `screen_state` still names the old one (ADR 0003 amended).
- **History is bounded by construction.** One row per screen, overwritten. Previous steps back through `sequence`, the saved play order of the cycle, so it works when shuffled.
- **The rotation service owns `playlist_rotations` and writes no other table.** It reads `wallpapers` to find an item's folder. Queries, the row schema and its mapping are in `rotation.sql.ts`; pure helpers (`planRecovery`, `step`, `reorder`, `playOrder`, `delayMs`, `retryDelayMs`, `rotationItem`) in `rotation.utils.ts`.

### Tables

One table beyond `playlists`, `playlist_items` and `screen_state`, added by migration `0005_playlist_rotations`, with an index on `playlist_id`.

```sql
CREATE TABLE playlist_rotations (
  screen TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,      -- raised by every write; stale work compares against it
  sequence TEXT NOT NULL,         -- JSON wallpaper ids in play order for this cycle
  position INTEGER NOT NULL,      -- index in sequence shown, or being applied
  phase TEXT NOT NULL,            -- 'applying' | 'waiting' | 'paused', checked in the service
  due_at INTEGER,                 -- epoch ms: the next switch while waiting, the next try after a failed show
  remaining_ms INTEGER,           -- while paused
  failures INTEGER NOT NULL DEFAULT 0, -- items in a row that could not be shown
  updated_at INTEGER NOT NULL
) STRICT
```

No history table and no job table. Deleting a playlist deletes its rotations; `screen_state` keeps the wallpaper, as ADR 0005 already says.

### Service

Shaped like the supervisor (ADR 0003): one action that takes a command, and one read.

```ts
// src/shared/contracts/playlist.ts

export type RotationPhase = 'applying' | 'waiting' | 'paused'

/** A playlist running on one screen. */
export interface Rotation {
  screen: string
  playlistId: string
  /** The item shown, or being shown while applying. */
  wallpaperId: WallpaperKey
  phase: RotationPhase
  /** When the next switch is due. Null while applying or paused. */
  dueAt: number | null
  /** Time left when paused. */
  remainingMs: number | null
  /** Where the item is in this cycle's play order, and how many items it has. */
  position: number
  length: number
}
```

```ts
// src/main/services/rotation/rotation.types.ts

export type RotationCommand =
  /** One rotation per screen, replacing whatever they show or rotate, in one `show`. Plays, even on a paused screen. */
  | { kind: 'start'; screens: string[]; playlistId: string }
  /** All rotating screens when `screens` is left out. `stop` leaves the current wallpaper showing. */
  | { kind: 'next' | 'previous' | 'pause' | 'resume' | 'stop'; screens?: string[] }
  /** The playlist was saved or deleted: rebuild each of its rotations' order, or end them. */
  | { kind: 'reload'; playlistId: string }
  /** One `show` with `replace` of every screen: rotating ones with their item, the rest as `others` places them. The first one recovers the saved rows. */
  | { kind: 'restore'; others: (current: ReadonlyMap<string, ScreenState>) => Promise<Placement[]> }
  /** The system woke from suspend. */
  | { kind: 'wake' }

export interface RotationResult {
  changed: string[]
  failed: {
    screen: string
    reason: 'not-rotating' | 'no-playlist' | 'empty-playlist' | 'nothing-playable' | 'missing-backend' | 'failed'
    message?: string
  }[]
  /** `restore` only: how its `show` went. */
  shown?: SupervisorResults['show']
}
```

```ts
// src/main/services/rotation/rotation.interface.ts

export interface IRotationService {
  /** Commands run one at a time. Each saves its row before it shows anything. Never fails. */
  dispatch(command: RotationCommand): Effect.Effect<RotationResult>

  /** Every rotating screen, from memory. Empty until the launch `restore`. */
  rotations(): ReadonlyMap<string, Rotation>
}
```

`makeRotationService(deps)` builds the service in the caller's scope, on a supervisor, the database, the playlist service, settings and a library rescan, so tests hand it fakes and `TestClock`. The app's instance lives in a scope that `closeRotation()` closes at quit, before the supervisor shuts down; nothing is written after that, and the rows stay for the next launch.

How the rest of the app uses it:

- **The wallpaper service** starts a playlist with `start` (`apply({ kind: 'playlist' })`), stops a screen's rotation before it applies a wallpaper there, which is how a manual apply cancels rotation, sends `stop` with its own `stop`, and sends `pause` and `resume` for rotating screens, which pauses the backend and the clock together. Reapply and restore are a rotation `restore` whose `others` builds the placements of the screens no rotation runs on.
- **The playlist routes** start a playlist in one command, `reload` after a save or a delete, `next` and `previous` through `playlist.step`, and read `active` from `rotations()`.
- **Main** dispatches `wake` on Electron's `powerMonitor` `resume`, and calls `closeRotation()` on `will-quit`.

## Decided while building

The ADR left these open. Each follows its leaning unless noted.

- **One launch `show`.** The rotation service runs it, as `restore`: inside the supervisor's queue it reads the saved rows, plans each, and places each rotating screen with its item; the wallpaper service's `others` places the rest. So leftovers are cleared once, and a rotating screen is never cleared by `replace`. **Change from the plan:** recovery runs in the first `restore`, not when the layer is built, because the rows have to be read where the launch show is built. Reapply after a settings change goes through the same command, so rotating screens restart with the current settings and their item.
- **Which table wins after a crash between the two writes.** For a screen with a `playlist_rotations` row, the row wins: the launch shows its item, whatever `screen_state` saved, and the supervisor then saves what it shows. A screen that `screen_state` saves with a playlist and no rotation row starts rotating on the wallpaper it shows, at that item's place. That is the upgrade from `--playlist`, whose screens arrive that way. It is also a crash after a manual apply ended the rotation but before it showed the wallpaper; the screen then comes back on its playlist, which is what it still showed.
- **Editing a running playlist** rebuilds `sequence` and keeps the item showing, at its new place, with its deadline, and a new revision. A shorter interval shortens the wait; a longer one applies from the next switch. When the item showing was removed, the rotation switches at once to the item that took its place. A playlist edited to nothing, or deleted, ends its rotations; their screens keep the wallpaper they show. Overrides apply from the next switch.
- **Shuffle.** A random playlist's `sequence` is shuffled when it starts. It is shuffled again when the cycle wraps forward, with the item just shown first and the position on the second, so the next item is never a repeat and previous steps back across the boundary.
- **Missing files and bounded retries.** An item whose wallpaper has no folder on disk, after one library rescan, is skipped at once and counts in `failures`. A start that fails (the backend dies at once) counts too, and saves the next item as `applying` with the time of its try in `due_at`, 2 s later, doubling to a minute, so a restart waits for it too. A failure streak walks the cycle as it is, without shuffling it again at its end, and in the direction the user asked (previous skips backwards), so a full cycle of failures tries each place once before it ends the rotation. A shown item resets the count. **Change from the plan:** the spacing comes from the saved `failures` and `due_at`, not from `Schedule`, so a restart keeps the backoff. A missing backend undoes a `start`; at launch or on a switch it keeps the row for a later launch and stops rotating this run.
- **`delay` units.** `playlists.delay` is in minutes whatever `time_unit` says: the editor converts the unit it shows into minutes, and Steam's config stores minutes. `delayMs` converts once, with a floor of one second, and is tested for every unit.
- **Which saved playlist settings rotation honours.** It honours `delay` (in minutes), `order` (sequential or random) and `overrides` (the playlist's engine flags over the app's settings). `mode` has one value, `timer`, which is what rotation is. It ignores three, which stay saved, so the Steam import, the editor and an older release keep them as they were:
  - `timeunit` only picks the unit the editor shows.
  - `updateonpause` and `videosequence` are Wallpaper Engine's own behaviours, which this branch does not build: by their names, switching while the wallpaper is paused, and letting a video end before switching. Whether `linux-wallpaperengine --playlist` honoured them was not checked.
- **Suspend.** On Electron's `powerMonitor` `resume`, `wake` restarts each waiting rotation's fiber from its saved wall-clock deadline: one switch at once if it passed during the suspend, none replayed.
- **Pause while applying** is accepted rather than refused: the item is shown paused, with a full interval left. `next` and `previous` on a paused screen keep it paused on the new item.
- **A switch to the wallpaper already showing** (a playlist of one, or a repeat) does not restart the backend, unless its options changed, as when the playlist's overrides were edited.
- **The restart after a sibling screen is replaced** records what each screen shows. A session is one wallpaper, so the item the supervisor restarts it with is the one it showed; the gap left in #171 and #177 closes without changing `IRenderer`.
- **When the database cannot be opened** there are no playlists to rotate: the playlist service finds none, so starting one reports that it was not found, and the editor already reports that saving fails. Restore still places the other screens. A write that fails while running stops that screen's rotation for the run and keeps its row.
- **Leftovers from the release before native playlists.** A per-screen `--playlist` backend is found by its `--screen-root`. On the window-mode screen, clearing also matches any windowed `--playlist`: this app no longer starts one, so one there was left by an older release, under a name the screen may no longer know (renamed, deleted, or lost because Steam's config did not read at the upgrade). The renderer tests narrow that pattern to their own marker, since they run real `pkill`.

## Why

- **Every crash case passed with the least code.** 154 lines against 269 for XState and 225 for workflows, with the same SQL underneath.
- **Stable and already here.** No new dependency, and nothing marked unstable. ADR 0005 already brings Effect into the main process.
- **Cancelling is interrupting.** Replacing the fiber drops its wait and anything it had not written yet; the revision check catches the rest.
- **Exact deadlines.** Timed switches landed 1–5 ms after the saved deadline, against 73–517 ms for the polled durable clock.
- **Nothing grows.** One row per screen, against 16 journal rows per switch.
- **Testable without waiting.** `TestClock` can drive `Effect.sleep` in unit tests. The prototype did not do this.

## What we gave up

- **Deadline recovery is our code.** About 20 lines (`planRecovery`) that a durable clock would have made unnecessary in principle. The prototype showed the clock does not save them in practice.
- **No statechart.** XState would have drawn the states and refused events a state does not handle. Here the states are the `phase` column and a loop, and the rules live in the SQL.
- **No journal.** Nothing records which switches happened. If the UI wants recent items, it needs a capped table later.
- **Timers stop during system suspend.** `Effect.sleep` runs on Node's timers, which do not count suspended time. Rotation re-plans on Electron's `powerMonitor` resume instead.
- **Every switch restarts the backend.** One wallpaper per session means each item is a new `linux-wallpaperengine` process, where `--playlist` switched inside one. Nobody has yet seen what a switch looks like on a real screen: a flash of the desktop between the old backend stopping and the new one drawing is likely.

## Rejected

- **XState with our own persistence.** It passed every case, but only by never using XState's persistence: snapshots drop pending timers and re-run promises. What is left is a second state model beside the row, a dependency outside the Effect stack, and promise actors that keep running after the machine moves on.
- **Effect workflows with the durable clock.** It passed every case after fixes, but it adds an unstable engine with its own tables and migrator, a polled clock, a journal that grows 16 rows per switch with no supported cleanup, and two commits per step that each activity must reconcile by hand. The row, the revision and the renderer cleanup are still needed.
- **Every option JAG-74 already rejected** (`cron`, plain `setTimeout` alone, BullMQ, Agenda, pg-boss, Temporal, Bree, `node-schedule`, systemd timers, APScheduler), for the reasons given there.

## Still open

- **What a switch looks like on a real screen.** Every item restarts the backend; see "What we gave up".
- **Window mode turned on while a playlist rotates on a real screen.** The rotation keeps drawing on that screen, unwindowed, while the other screens move into the window. Turned off, the rotation in the window ends at the reapply and the window clears, as a wallpaper in it does.
- **Filter-based playlists** wait for the shared filter model (JAG-196). **Items from other providers** need those providers (JAG-73); the model takes any wallpaper id and the renderer is picked by the item's kind.
- **Revisit the workflow engine** if rotation ever moves out of the tray app (JAG-74 keeps it in), or once `effect/workflow` is stable and has retention for workflow entities.

## Build order

1. The `playlist_rotations` migration and the rotation service with `start`, `stop` and launch recovery, behind the supervisor of ADR 0003.
2. Pause, resume, next and previous; manual apply stops rotation.
3. Missing files, bounded retries and suspend handling; then remove `--playlist` (`startPlaylistProcess`, `launchPlaylist`, the Steam config writer and the random-start workaround).
