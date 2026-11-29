# 6. Playlist rotation runs on plain Effect fibers, with its deadlines saved in SQLite

Status: proposed, 2026-11-29. Issues: JAG-74, JAG-72. Builds on ADR 0002, 0003 and 0005.

## Context

Native playlists replace `linux-wallpaperengine --playlist` with rotation the app owns: for each screen, choose the next item, show it through the supervisor, wait, and switch again, surviving a crash without duplicate renderers or replayed switches. JAG-74 shortlisted two ways to build the timer and leaned towards the first:

1. XState with our own persistence in SQLite.
2. Effect workflows with a durable clock (`@effect/workflow`, `@effect/cluster`, 0.x).

Since then the main process started moving to Effect (ADR 0005) and `effect` 4.1.7 is installed. In Effect 4 there are no separate workflow packages: `effect/workflow` (`Workflow`, `Activity`, `DurableClock`) and `effect/cluster` (`SingleRunner`, `ClusterWorkflowEngine`, `SqlMessageStorage` with a SQLite dialect) ship inside `effect`. Every one of their modules is marked `@stability unstable` (627 tags), and the changelog from 4.0.4 to 4.1.7 lists about 70 fixes to workflows and the cluster, ten of them in 4.1.6.

We built [a prototype](https://github.com/jagrat7/linux-wallpaper-engine/blob/93f3c6f3af30696bf583f6346be6f15feea18803/dev/prototypes/playlist-scheduler/README.md), kept on draft PR #172 rather than in the app, of both, and of a third option, plain Effect fibers with deadlines saved in SQLite. Each ran on the real `services/database` layer with a throwaway file and a fake renderer, a detached `sleep` that outlives the killed process as a real backend does. A harness killed each runner with SIGKILL at chosen moments.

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

Playlist rotation is plain Effect: a rotation service with one fiber per screen in a `FiberMap`, waiting with `Effect.sleep` until the deadline saved in SQLite. It uses only stable modules (`Effect`, `FiberMap`, `Clock`, `Queue`, `Schedule` for retries).

**Rotation** is the new word for a playlist running on one screen (see GLOSSARY.md); "session" already means one running backend. The prototype's table is `playlist_sessions`; the real one is `playlist_rotations`.

### Rules

- **Save the switch, then show it.** Choosing the next item writes the row as `applying` with the new revision, in one transaction, before the supervisor is asked to show anything.
- **Every write raises the revision.** Scheduled work carries the revision it was scheduled under and is refused when the row has moved on. A user's next, previous, start, pause, resume or stop always wins.
- **One fiber per screen.** Every command writes its row, then replaces the screen's fiber with `FiberMap.run`, which interrupts the pending wait at once. Commands run one at a time.
- **Recover from the row alone, never by replaying.** At launch each rotation is planned from its row (`planRecovery`):

  | Saved phase | At launch |
  | -- | -- |
  | `applying` | Show the saved item again, same revision |
  | `waiting`, deadline not reached | Show the current item, wait for the rest of the time |
  | `waiting`, deadline passed | Switch once to the next item. Missed switches are not replayed |
  | `paused` | Show the current item paused |

- **Kill leftovers before showing.** Launch clears each rotation screen through the supervisor before anything is shown on it.
- **History is bounded by construction.** One row per screen, overwritten. Previous steps back through `sequence`, the saved play order of the cycle, so it works when shuffled.

### Tables

One table beyond `playlists`, `playlist_items` and `screen_state`, as a new migration. The rotation service owns it, as the supervisor owns `screen_state` (ADR 0005: each service owns its tables).

```sql
CREATE TABLE playlist_rotations (
  screen TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,      -- raised by every write; stale work compares against it
  sequence TEXT NOT NULL,         -- JSON wallpaper ids in play order for this cycle
  position INTEGER NOT NULL,      -- index in sequence shown, or being applied
  phase TEXT NOT NULL,            -- 'applying' | 'waiting' | 'paused', checked in the service
  due_at INTEGER,                 -- epoch ms, while waiting
  remaining_ms INTEGER,           -- while paused
  failures INTEGER NOT NULL DEFAULT 0, -- failed applies in a row, for bounded retries (not prototyped)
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
  wallpaperId: string
  phase: RotationPhase
  /** When the next switch is due. Null while applying or paused. */
  dueAt: number | null
  /** Time left when paused. */
  remainingMs: number | null
}
```

```ts
// src/main/services/rotation/rotation.types.ts

export type RotationCommand =
  /** Start a playlist on screens, replacing any rotation there. Shows the first item at once. */
  | { kind: 'start'; screens: string[]; playlistId: string }
  /** All rotating screens when `screens` is left out. `stop` leaves the current wallpaper showing. */
  | { kind: 'next' | 'previous' | 'pause' | 'resume' | 'stop'; screens?: string[] }

export interface RotationResult {
  changed: string[]
  failed: { screen: string; reason: 'not-rotating' | 'empty-playlist' | 'missing-backend' }[]
}
```

```ts
// src/main/services/rotation/rotation.interface.ts

/**
 * Runs each screen's playlist: saves the next switch, shows it through the supervisor,
 * waits until it is due, and picks up from the saved rows after a restart.
 */
export interface IRotationService {
  /** Commands run one at a time. Each saves its row before it shows anything. */
  dispatch(command: RotationCommand): Effect.Effect<RotationResult>

  /** Every rotating screen, from memory. */
  rotations(): ReadonlyMap<string, Rotation>
}
```

Launch recovery runs when the service's layer is built, and its scope interrupts every fiber at quit. Applying a single wallpaper on a screen dispatches `stop` for it first, which is how a manual apply cancels rotation. `planRecovery`, `stepPosition` and the delay conversion are pure and go in `rotation.utils.ts`.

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
- **Timers stop during system suspend.** `Effect.sleep` runs on Node's timers, which do not count suspended time. Rotation re-plans on Electron's `powerMonitor` resume instead (not prototyped).

## Rejected

- **XState with our own persistence.** It passed every case, but only by never using XState's persistence: snapshots drop pending timers and re-run promises. What is left is a second state model beside the row, a dependency outside the Effect stack, and promise actors that keep running after the machine moves on.
- **Effect workflows with the durable clock.** It passed every case after fixes, but it adds an unstable engine with its own tables and migrator, a polled clock, a journal that grows 16 rows per switch with no supported cleanup, and two commits per step that each activity must reconcile by hand. The row, the revision and the renderer cleanup are still needed.
- **Every option JAG-74 already rejected** (`cron`, plain `setTimeout` alone, BullMQ, Agenda, pg-boss, Temporal, Bree, `node-schedule`, systemd timers, APScheduler), for the reasons given there.

## Still open

- **Not tested:** a real renderer, real system suspend, more than one screen at once, missing files and bounded retries, and Electron's Node 22 (the prototype ran on Node 26). The prototype's `phase` checks also refuse pause while a switch is applying instead of queueing it.
- **Launch order with the supervisor.** In the prototype the scheduler cleared and restored its own screens. In the app the supervisor restores `screen_state` at launch with `show({ replace: true })` (ADR 0003). Leaning towards one launch `show` whose placements come from both `screen_state` and rotation recovery, so leftovers are cleared once.
- **Editing a running playlist.** The prototype only switched playlists. Leaning towards rebuilding `sequence` and keeping the current item, with a new revision.
- **Shuffle.** `sequence` is shuffled once per cycle; when to reshuffle is undecided.
- **Missing files.** Leaning towards skipping to the next item, counting `failures`, and stopping the rotation after one full cycle of failures, with retries spaced by `Schedule`.
- **`delay` units.** `playlists.delay` is in minutes whatever `time_unit` says, as Steam stores it. The rotation service should convert once, in utils.
- **Revisit the workflow engine** if rotation ever moves out of the tray app (JAG-74 keeps it in), or once `effect/workflow` is stable and has retention for workflow entities.

## Build order

1. The `playlist_rotations` migration and the rotation service with `start`, `stop` and launch recovery, behind the supervisor of ADR 0003.
2. Pause, resume, next and previous; manual apply stops rotation.
3. Missing files, bounded retries and suspend handling; then remove `--playlist` (`startPlaylistProcess`, `launchPlaylist`, `restartPlaylists`).
