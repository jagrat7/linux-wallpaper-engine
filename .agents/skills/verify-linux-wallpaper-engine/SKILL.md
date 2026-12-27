---
name: verify-linux-wallpaper-engine
description: Launch and drive the Linux Wallpaper Engine Electron app (React UI over Effect RPC) in an isolated dev instance, then capture proof that a feature works — ARIA snapshots, screenshots, and the persisted store/config files. Use when asked to verify, test, demo, or screenshot a change to the app UI or behavior (installed library, settings, applying wallpapers, playlists, workshop), or to confirm a fix in the real app rather than unit tests.
---

# Verify Linux Wallpaper Engine

The app is an Electron app: `src/main` (backend services and Effect RPC handlers), `src/renderer` (React, TanStack hash router), `src/preload`. The surface you drive is the renderer UI. Electron main runs the real backend, so it reads your real Steam library and spawns real `linux-wallpaperengine` processes.

Use `dev/verify/lwe` (call it `$LWE` below) to launch, health-check, and clean up the verification instance. It wraps the repo's own dev command (`node scripts/app.mjs dev` with `DEV_TARGET`, which is what `bun dev` / `bun run dev:desktop` run) and drives the UI over CDP with `playwright-core`.

```bash
LWE=dev/verify/lwe   # from the repo root
```

## Targets

| Target | Command | What runs | Use for |
| --- | --- | --- | --- |
| `web` (default) | `$LWE launch web` | `DEV_TARGET=web`: Electron main with no window plus the dev WS backend on `127.0.0.1`, port 5180 or the next free one. Headless Chromium opens the printed `Web preview:` URL. | Almost everything, including when the user's own `bun dev` is running. Invisible and needs no window manager. |
| `desktop` | `$LWE launch desktop` | `DEV_TARGET=desktop`: the real Electron window with `--remote-debugging-port`. | Native-only paths: tray, window close/minimize, IPC transport. Runs on a virtual display (`xvfb-run`), so nothing opens on the user's screen. Never use it as a fallback for `web`. |

`$LWE launch desktop --visible` opens the window on the user's screen instead. Use it only when the user asked to watch, or agreed after you said why the virtual display is not enough. The virtual display has no window manager, so tiling, focus and real minimizing need it. If `xvfb-run` is missing, launch stops and names the package: ask the user to install it, and don't switch to `--visible` on your own.

A virtual display hides windows only. The run still shares the session's D-Bus, so a tray icon, a notification or the system folder picker appears on the real desktop.

Both targets render the same renderer code and call the same Effect RPC group (ADR 0007). The window talks to main over a MessagePort; the browser target uses a WebSocket instead (`src/main/development/gateway.ts`).

## Isolation: what is and isn't sandboxed

- **Isolated:** the electron-store files `settings.json`, `active-wallpapers.json` and `wallpaper-overrides.json` (read once by the import, then left alone), and the SQLite file `library.db` that holds the library, overrides, compatibility, playlists and what each screen shows (`screen_state`). Launch sets `XDG_CONFIG_HOME=$RUN/config`, so the store lives in `$RUN/config/Linux Wallpaper Engine/` and the user's `~/.config/Linux Wallpaper Engine/` is never touched. Each run starts from default settings.
- **Shared, read-only:** the Steam library (`~/.local/share/Steam/...workshop/content/431960`). The Installed grid shows the user's real wallpapers.
- **Shared and writable: Steam's playlists config.** Playlists live in the run's `library.db`; the first launch imports the ones in Steam's `steamapps/common/wallpaper_engine/config.json` without changing it. Applying a playlist writes it into that file under its name, because `linux-wallpaperengine --playlist` reads it there, and that is the file the user's real app uses. Launch copies it to `$RUN/artifacts/steam-config.before.json`. `$LWE steam-config diff` shows what changed, and cleanup warns if the file differs. Only create playlists named `lwe-verify-<something>`. To apply one without touching the real file, launch with `HOME` pointing at a temporary folder holding a fake Steam library and a fake `linux-wallpaperengine` first on `PATH`. `$LWE steam-config restore` exists, but it overwrites the live file. Use it only when this run made the only change.
- **Shared and system-wide: wallpaper processes.** Applying a wallpaper spawns `linux-wallpaperengine` on the real monitor. It first `pkill`s any host program already on that screen, so it takes over the user's real desktop wallpaper. Two stop paths run `pkill -9 -f linux-wallpaperengine` and **kill every host program on the machine**, including ones the user started: any Stop while Settings → `Window mode` is on, and the tray's `Stop Wallpaper`. Per-screen Stop with window mode off kills only host programs on that screen, but that can still be the user's. Read `docs/features/wallpaper-apply.md` before touching Apply, Stop, Pause, Mute or Random.
- **Ports.** The user's own `bun dev` keeps the default backend port `5180`. Launch picks the next free one and passes it as `DEV_BACKEND_PORT`, and Vite and CDP ports are picked automatically too, so a web run works beside the user's instance. Never drive an instance this run didn't start.
- The user may have their own instance running from the repo, an Electron process whose cwd is the repo root. Leave it alone; it uses the real config dir.

## Launch

```bash
$LWE setup              # once per checkout: installs playwright-core@1.58.2 into dev/verify/.tools/ (nothing global)
$LWE launch web         # or: $LWE launch desktop
```

Ready means launch printed `ready: run=/tmp/lwe-verify/<run-id> target=... app=http://localhost:5173 cdp=http://127.0.0.1:9333`. Launch waits for the `Web preview:` line (web) or `Launched Electron app` (desktop), a CDP page on the app origin, and the bottom bar `Installed` button. A cold start takes about 15–40 s. Launch fails fast and prints `logs/dev.log` if the dev process dies.

Prerequisites: `bun install --frozen-lockfile` already done, `bun` and `node` on PATH, `chromium` or `google-chrome-stable` for `web` (override with `LWE_BROWSER=`), and `xvfb-run` for `desktop`. The `linux-wallpaperengine` binary is only needed to apply wallpapers.

The current run is the symlink `/tmp/lwe-verify/current`. Set `LWE_RUN=/tmp/lwe-verify/<id>` to address a specific run.

## Doctor

```bash
$LWE doctor
```

Doctor is read-only. It checks the dev and browser process groups are alive, the renderer URL answers, CDP has a page on the app origin, the run's backend port is owned by our process group (web), Electron main's `XDG_CONFIG_HOME` is the run's isolated dir, and the renderer has mounted. It also lists `linux-wallpaperengine` processes split into "started by this run" and "existed before launch (never touch)", and prints the git rev the run was built from next to the current HEAD. Run it first, and again whenever anything looks off. If it prints `UNHEALTHY`, run `$LWE cleanup` and relaunch. Don't drive a half-dead instance.

Doctor also rejects fatal errors in the run's Electron and Chromium logs. A healthy running instance does not prove a clean shutdown: cleanup must succeed too.

The dev server hot-reloads renderer edits. Main-process edits (`src/main/**`) need a relaunch: cleanup, then launch.

## Drive

Use browser automation when you think `drive` cannot test the change or leaves gaps in the evidence. It replaces only `drive`; keep using the other CLI commands and the same test backend and data.

`$LWE drive <command> [flags]`: one action per call, attached over CDP. The page state persists between calls.

| Command | Example |
| --- | --- |
| `goto <route>` | `$LWE drive goto /settings`. Routes are hash routes: `/`, `/workshop`, `/playlists`, `/playlists/editor`, `/displays`, `/settings`. |
| `click` / `hover` | `$LWE drive click --role button --name Settings --exact` |
| `fill` | `$LWE drive fill --role textbox --name "Search wallpapers..." --value astronaut` |
| `press` | `$LWE drive press --key Escape` (page-level) or with a locator |
| `wait` | `$LWE drive wait --role heading --name Settings [--state hidden] [--timeout 15000]` |
| `snapshot` | `$LWE drive snapshot [--css main] [--path f.aria.txt]` prints the ARIA tree. Use it to discover handles. |
| `screenshot` | `$LWE drive screenshot --path f.png [--row Mute] [--full]`. A locator flag scrolls that element into view first. |
| `text` / `attr` / `count` | `$LWE drive attr --row Mute --attr aria-checked` |
| `eval` | `$LWE drive eval 'document.title'` is for reading state only, never for mutating it. |
| `url` / `reload` | |

Locator flags: `--role R [--name N] [--exact]`, `--label`, `--placeholder`, `--text`, `--css` (also accepts `xpath=...`), `--nth i`, `--within <css>`, `--timeout ms`. There is also **`--row "<label>"`**: Settings and override rows render `<div><span>Label</span>control</div>` with unnamed sliders and comboboxes (and, in override rows, switches). `--row Mute` gets the row's `switch`; add `--role combobox` or `--role slider` for other controls.

Stable handles in this app:
- The bottom bar's page buttons are `Installed`, `Browse` (the Workshop page, `#/workshop`), `Playlists`, `Displays` and `Settings`. Use `--exact`, because `Settings` also matches other buttons.
- Status part of the bottom bar (`contentinfo`): one `group` per screen, named after it, with `No active wallpaper` or a button with the active title or playlist, and its own `Pause wallpaper`/`Resume wallpaper` and `Stop wallpaper`. One `Mute`/`Unmute` serves all screens. With several screens playing, scope with `--within '[role=group][aria-label="DP-1"]'`.
- Wallpaper cards are `heading "<title>" [level=3]`. Clicking one opens the details panel, a `complementary` with `heading [level=2]` and the `Apply` split button.
- Unnamed icon buttons show up as bare `button` in snapshots. Reach them by structure (see the feature files), not by coordinates.

## Evidence

Write proof into the run's artifacts dir, one folder per feature: `/tmp/lwe-verify/current/artifacts/<feature-id>/`. **Resolve the real path first** (`readlink -f /tmp/lwe-verify/current`) and record it. Cleanup removes the `current` symlink, but the run dir and its `artifacts/` and `logs/` stay.

Proof standards:
- Drive the real user path: bottom bar, buttons, the keyboard. Don't call RPC procedures directly, and don't set store files by hand to fake state.
- Capture the action and the result. Take an ARIA snapshot or screenshot before, do the action, then capture after. A screenshot of the final screen alone isn't proof.
- Verify side effects as well as the UI:
  - Settings: `$LWE store settings` (the isolated JSON). Screens: `$LWE db "SELECT * FROM screen_state"`. To test restore after an upgrade, put an `active-wallpapers.json` in `$LWE_VERIFY_ROOT/<run id>/config/Linux Wallpaper Engine/` before `LWE_RUN_ID=<run id> $LWE launch`. For a second launch, copy that config folder into a new run folder before `cleanup`, which deletes it, and quit Electron with SIGTERM first: cleanup kills the host programs before Electron, which the app reads as crashes and forgets the screens.
  - Library, overrides and compatibility: `$LWE db "SELECT * FROM wallpaper_overrides"`, `$LWE db "SELECT * FROM compatibility"` (the isolated `library.db`, through `sqlite3`).
  - Playlists: `$LWE db "SELECT * FROM playlists"` and `playlist_items`; after applying one, `$LWE steam-config diff`.
  - Wallpaper processes: `$LWE host-programs`, or `pgrep -af linux-wallpaperengine` for the exact argv (`--screen-root`, `--bg <id>`, `--window`, `--silent`).
- Prove persistence with a second view: `$LWE drive reload` or navigate away and back, then re-read the value.
- `logs/dev.log` has main-process output. Copy relevant lines into the artifact folder if they are part of the proof.
- No mocks. The only isolation is the config dir. Workshop needs network and a running, logged-in Steam. If it's unavailable, report the path as unverified rather than proving it some other way.
- Report each feature ID, the entry point you used, and the artifact paths. A sub-feature you skipped is reported as skipped, not as verified through a different path.

## Cleanup

```bash
$LWE cleanup
```

Cleanup kills `linux-wallpaperengine` processes this run spawned: children of our Electron, plus pids recorded during the run. It never touches host programs listed as pre-existing. It first sends TERM to the Electron main process and the headless Chromium parent individually, allowing each parent to stop its own helpers. Only after those parents stop does it terminate remaining processes in this run's groups. Never terminate the whole group first: killing Chromium's GPU/network helpers alongside its parent can make the parent crash during shutdown.

Cleanup deletes `$RUN/config` and `$RUN/chrome`, removes the `current` symlink, and preserves `$RUN/artifacts/` and `$RUN/logs/`, including `logs/cleanup.log`. A forced shutdown, fatal Electron/Chromium log entry, or port still bound makes cleanup return nonzero even though it finishes removing scratch data. Treat that as failed verification; don't report the run as passing. Successful cleanup prints `shutdown verified: no fatal errors or forced termination`. Never kill by process name: the user's own Electron instance and wallpapers share the names.

Run cleanup after every failed attempt too, then relaunch. Confirm afterwards that `ls <run dir>/artifacts` still shows your proof.

## Feature map

`docs/features/README.md` indexes one recipe per user-facing feature: preconditions, every entry point, exact drive commands, the observable end state, and gotchas. Read the matching file before driving. A proof that covers one entry point while the map lists others is incomplete. Keep the map current with `/maintain-verification-skill`.
