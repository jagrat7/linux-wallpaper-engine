# Playlist scheduler prototype (JAG-74)

Throwaway code that decided [ADR 0006](../../../docs/adr/0006-playlist-rotation-on-effect-fibers.md). It is not part of the app build and nothing in `src/` imports it.

Three runners rotate a playlist on one fake screen, and a harness kills them with SIGKILL at chosen moments:

| Folder      | Candidate                                                  | Timer                                                           | Lines |
| ----------- | ---------------------------------------------------------- | --------------------------------------------------------------- | ----- |
| `xstate/`   | XState 5.33.4, our persistence in SQLite                   | `after` with a delay computed from the saved deadline           | 269   |
| `workflow/` | `effect/workflow` + `effect/cluster` from `effect` 4.1.7   | `DurableClock.sleep` on `SingleRunner` with SQL message storage | 225   |
| `fibers/`   | Plain Effect: `FiberMap`, `Effect.sleep`, `Clock`, `Queue` | `Effect.sleep` until the saved deadline                         | 154   |

All three share `shared/`: the real `services/database` layer with one extra migration (`schema.ts`), the compare-and-set SQL (`store.ts`), the pure recovery planner (`playlist.ts`), and a fake supervisor (`supervisor.ts`) whose backend is a detached `sleep 3600` renamed `fake-renderer run=<id> screen=<s> item=<id>`, so it outlives a killed runner the way `linux-wallpaperengine` does and can be counted from `/proc`.

Nothing here starts `linux-wallpaperengine` or touches the desktop. Each case gets a fresh database in the OS temp folder, deleted afterwards (set `PROTO_KEEP_DB=1` to keep it).

## Run

```sh
cd dev/prototypes/playlist-scheduler
bun install                 # xstate, only for this folder
./run.sh                    # every candidate, every case (~5 minutes)
./run.sh fibers --case controls
node .build/xstate-naive-restore.mjs   # after one ./run.sh, which bundles it
```

`run.sh` bundles with esbuild first: the app's `src/` files are not ESM-clean for `tsx` under Node 26.

## Cases

Playlist delay 3 s, renderer start 600 ms. Every case also checks, by sampling `/proc` every 20 ms, that a screen never has more than one renderer, and, by reading the database the moment each renderer is spawned, that the row already named that item (the switch was saved before it was applied).

| Case                     | What the harness does                                                                    | Passes when                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `kill-during-wait`       | Kill 1 s into the wait, restart 0.5 s later                                              | The switch happens at the saved deadline, not a full delay after restart                              |
| `kill-during-apply`      | Kill the moment the next renderer is spawned                                             | The saved switch is shown again at the same revision, the orphan is killed, rotation goes on          |
| `restart-after-deadline` | Kill right after an apply, stay down for 3 deadlines                                     | Exactly one switch on restart, to the next item                                                       |
| `change-mid-switch`      | Start playlist 2 while playlist 1's switch is being applied                              | The in-flight switch never completes, nothing from playlist 1 runs again                              |
| `change-then-kill`       | Change playlist while a playlist 1 timer is pending, kill, wait past that timer, restart | The stale timer does nothing                                                                          |
| `controls`               | Pause, kill while paused, restart, resume, next, previous                                | Paused survives restart, resume keeps the time left, next and previous are immediate, no stray timers |
| `soak`                   | 30 switches every 300 ms                                                                 | Stored rows do not grow with the number of switches                                                   |

## Results

`results/<candidate>/<case>.txt` holds each run's checks and raw output: runner events with timestamps, every kill and restart, the row read at each spawn, and the final tables. `results/summary.txt` is the last full run; `summary.rounds-2-3.txt` repeats the crash cases twice more.

Saved extra runs:

- `results/workflow/restart-after-deadline.before-idempotent-activities.txt`: the first workflow run lost rotation. The kill landed after our row was committed and before the engine journaled the activity, so the activity ran again on restart, saw `waiting` and stopped.
- `results/workflow/kill-during-wait.default-poll-10s.txt`: with the default `entityMessagePollInterval` the durable clock fired 9.6 s late.
- `results/workflow/kill-during-wait.sql-runner-storage.txt`: SQL runner storage instead of memory.
- `results/xstate/naive-restore.txt`: XState's own `getPersistedSnapshot()` drops a pending `after` timer and re-runs an invoked promise.
