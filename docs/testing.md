# Testing

Tests run the real code. A test of a service uses the real service, with the real services it depends on, real SQLite and real files. No service is mocked to test another. A test checks what can be seen from outside: the command line the backend gets, the processes left running, the rows in SQLite, the files on disk and the values a service returns.

Each test sits next to the code it covers, as `<module>.test.ts`. Plain unit tests with hand-picked examples and [fast-check](https://fast-check.dev) properties with generated input share the same file.

## Where tests run

| Run | What | When |
| --- | --- | --- |
| `bun run test` | Every `*.test.ts`, in a few seconds. Services run against the fake programs below. | Pull requests (`Checks`) and every release |
| `bun run test:backend` | `wallpaper-engine.backend.test.ts` against the real `linux-wallpaperengine`, on a virtual X display with software OpenGL. Skipped without `LWE_REAL_BACKEND`. | Release only (`Backend tests`), or by hand on a branch |
| `bun run test:e2e` | The e2e suite in `e2e/*.e2e.ts`: the packaged app, driven through its window, on the same throwaway machine. Needs `bun run package` first. `bun run test` never runs it. | Pull requests that change the app or the suite (`E2E tests`), every release, and by hand |
| `Distro tests` | Builds each package, then installs, launches and checks it on Debian, Fedora, Arch and the AppImage, and runs the e2e suite against the installed app. | Release only, or by hand on a branch |

To run a release-only workflow on a branch, open it in the Actions tab and choose "Run workflow".

## Running

```bash
bun run test                                     # every test, the default number of runs
FAST_CHECK_SCALE=20 bun run test src/main        # 20 times the runs, and 20 times the timeouts
FAST_CHECK_SEED=-123 FAST_CHECK_PATH="4:1:0" bun run test src/main/services/supervisor
```

When a property fails, fast-check shrinks the input to a small counterexample and prints it with its `seed` and `path`. Pass those back as `FAST_CHECK_SEED` and `FAST_CHECK_PATH` to replay that exact case. The logs of passing tests are hidden (`silent: 'passed-only'`), but a failing test prints its own.

Pass `params(runs)` to every `fc.assert`, and `timeout(ms)` to any slow `it`. Both come from `#test/helpers/arbitraries`, and both scale with `FAST_CHECK_SCALE`.

## The throwaway machine: `test/helpers/`

Tests that run services share one setup, imported as `#test/helpers/<file>`:

| File | What it gives |
| --- | --- |
| `test-env.ts` | `createTestEnv(options)` builds a machine in a temporary folder:<br>• HOME and the four `XDG_*_HOME` folders<br>• the app's userData folder and `library.db` path<br>• a Steam library<br>• a `bin` folder that is the **only** entry on PATH<br>It sets these in `process.env` until `dispose()`. `env.vars` holds the same variables for a child process. |
| `fake-commands.ts` | The programs in `bin`:<br>• a fake `linux-wallpaperengine` that records its argv and stays alive (`exec -a … sleep`), so SIGTERM, SIGSTOP and SIGCONT behave as they do for the real one. A wallpaper folder can make it write stderr (`backend-stderr.txt`) and die (`backend-exits`).<br>• `xrandr` and `hyprctl` with the monitors you choose<br>• the `gdbus` portal<br>• `writeStub` for any other command<br>Also `liveBackends`, `waitFor`, `spawnRunProcess` and `killRunProcesses`. |
| `steam-library.ts` | `createSteamLibrary(root, wallpapers)` writes Workshop folders, presets, the assets folder, Wallpaper Engine's `config.json` and `libraryfolders.vdf`. A wallpaper's `project.json` can be valid, missing or corrupt. |
| `app.ts` | `bootApp(env)` loads fresh copies of the main-process modules (`vi.resetModules()`) and opens the database as main does at launch. `app.load('supervisor')` returns that module. `app.sql` runs raw SQL, `app.seedLibrary` saves wallpaper rows, and `app.quit()` shuts down as the app does. Booting again is a relaunch. |
| `electron.ts` | The `electron` module in tests (a `test.alias` in `vite.config.mts`), because `electron-store` will not load outside Electron. `app.getPath('userData')` is the machine's userData folder. |
| `arbitraries.ts` | `params`, `timeout` and the shared generators: `workshopId`, `anyTitle`, `wallpaperOverrides`, `hex6`. |
| `engine-flags.ts` | `engineFlags(overrides, settings)`: the backend flags the settings and overrides give, as the documented rules say. Tests compare argv against it. |

### What is still a stand-in, and why

- **`linux-wallpaperengine`** is a fake in `bun run test`, so pull requests stay fast. `bun run test:backend` runs the real one before each release. With `createTestEnv({ realBackend })`, the fake records its argv and then becomes the real program, keeping its pid and run marker. The real program needs an assets folder but not Wallpaper Engine's own assets: the test library's empty one is enough for a video wallpaper. It also needs `XDG_SESSION_TYPE` to pick X11 or Wayland.
- **`xrandr`, `hyprctl` and `gdbus`** are fakes, so a test chooses the monitors and the desktop portal's answers.
- **`electron`** is a stand-in module, because main-process code runs outside Electron in tests.
- **`pkexec`, `sudo` and the package managers** are stubs that fail until a test answers them.

### Safety rules the helpers enforce

- **The PATH is hermetic.** PATH holds only the run's `bin` folder. A few host tools are linked into it (`bash`, `sh`, `env`, `sleep`, `cat`, `pkill`, `du`, `file`, `ffprobe`). A real `linux-wallpaperengine` elsewhere on the machine can never be found from a test.
- **Dangerous commands are guarded.** Every command in `GUARDED_COMMANDS` is a stub that fails with exit code 127 until a test answers it: `pkexec`, `sudo`, the package managers, `flatpak`, `nix` and the other wallpaper tools. No test runs a package manager or asks for a password.
- **Each run has its own marker.** Every fake process carries `LWE_TEST_RUN=<crypto.randomUUID()>` in its environment. Cleanup (`dispose`, `killRunProcesses`) reads `/proc/<pid>/environ` and kills only processes with this run's id. **Never `pkill` by a name or by a marker shared between runs**: two test runs, a dev instance and the user's real wallpaper can all be alive on the same machine.
- **Screen names are unique.** `env.screen('DP-1')` returns a name such as `T1a2b3c4d-DP-1`. The app kills backends with `pkill -f … --screen-root <screen>`, so a test that uses real screen names could stop a real wallpaper.
- **Decoys prove nothing else gets killed.** The supervisor test also starts a backend on a lookalike screen (`DPx1`), one on `HDMI-A-10`, a windowed backend and an unrelated process that mentions `--screen-root`. It checks after every step that all of them are still alive.

### Fixtures

- `src/main/services/database/fixtures/`: the legacy JSON files (`active-wallpapers.json`, `steam-config.json`, `wallpaper-overrides.json`) the migration test imports as golden files.
- `src/main/services/renderers/wallpaper-engine/fixtures/video-wallpaper/`: a 3-second, 4 KB test-pattern video wallpaper for the real backend.

## The service tests

| File | Covers |
| --- | --- |
| `supervisor/supervisor.test.ts` | A model-based test (`fc.commands`) of `SupervisorService` with the Wallpaper Engine renderer. The commands are:<br>• apply on one or several screens, shared or separate<br>• sound on and off<br>• pause and resume<br>• stop one screen or all<br>• a backend that dies on its own<br>• a relaunch that restores the saved screens and kills leftover backends<br>After each step, it checks the model against `screens()`, the live fakes and their argv, the `screen_state` rows and the decoys. |
| `database/database.migrations.test.ts` | The migrations and the legacy JSON imports, with the fixtures and generated files: unicode, Windows paths, junk entries, fractional times, and screens playing playlists. It checks that imports are idempotent, corrupt or missing files are handled, transactions roll back, a backup is made before pending migrations, and a damaged database file is refused. Times the import sets are read off the real clock. |
| `providers/steam/steam.test.ts` | The Steam provider over a generated library, its cache and its change announcements. |
| `playlists/playlist.test.ts` | `PlaylistService` CRUD as a model, with ordering, refusals, overrides and relaunch. The playlist runner's command line, and its merge into Steam's `config.json`. |
| `renderers/wallpaper-engine/wallpaper-engine.test.ts` | The renderer's argv for generated options, saved overrides, `assetsDir` and debug mode. A backend that exits early is recorded as broken. |
| `renderers/wallpaper-engine/wallpaper-engine.backend.test.ts` | The real backend plays the test video in a window and on a screen, and pauses, resumes and stops. The probe tells a wallpaper that plays from one it cannot load. |
| `settings.test.ts` | `settingsToArgs` gives the flags `engineFlags` does, for any settings. |
| `compatibility.test.ts` | `CompatibilityService` marks and scans as a model. Scans use the renderer's real probe, and each wallpaper folder scripts what the backend writes. One test waits out the probe's five seconds for backends that keep running. |
| `system-theme/system-theme.test.ts` | Omarchy `colors.toml`, Hyprland conf with sourced files and variables, the precedence between theme sources, and the portal. |

The unit tests of pure code have generated-input properties next to their examples: wallpaper keys, versions, `project.json` properties, `--page`, the RPC transport over a real `MessagePort`, and the `SettingsUpdate` and `ScreenTarget` schemas.

## The e2e suite: `e2e/`

Eight tests of the paths a user can't do without, against the packaged app, through [e2e](https://e2e.com) and `@e2e-dev/electron`. Every step uses a locator or `expect`: no test asks a model (`agent.act`, `agent.assert`), so a run is deterministic and needs no API key. Telemetry is off everywhere (`E2E_TELEMETRY_DISABLED=1` in the script, the workflows and `distro-smoke.sh`).

### Running it

```bash
bun run package     # builds release/linux-unpacked/linux-wallpaper-engine
bun run test:e2e    # the whole suite, about 20 s
bun run test:e2e e2e/playlists.e2e.ts
```

It needs an X display. CI runs it under `xvfb-run -a`. On a desktop it opens the app's window on your screen, one test at a time: run it under `DISPLAY=:0` (XWayland on a Wayland session). The app is started with `--ozone-platform=x11` either way. Nothing touches your config, screens or wallpapers: each test gets its own machine and user-data folder.

`LWE_E2E_EXECUTABLE` points the suite at another build, such as an installed package. `LWE_E2E_OUTPUT` moves the results folder from `.e2e/`: `junit.xml`, and a `trace.md` for each failed test, with every step and the window's accessibility tree.

### The tests

| File | Covers |
| --- | --- |
| `library.e2e.ts` | The sample wallpapers are listed, the search narrows them, and a card opens the details panel with its tags and the custom properties of its `project.json`. |
| `apply.e2e.ts` | A property override is saved to `wallpaper_overrides`. Apply to screen A spawns one backend whose argv is exactly `--screen-root`, `--bg`, the default settings' flags, `--assets-dir` and `--set-property`. The status bar shows the title, and `screen_state` and `last_applied_at` record it. |
| `stop.e2e.ts` | With backends on A and B, and decoys on a lookalike screen, in a window and in another program naming A, Stop in the status bar kills only A's backend. |
| `pause-mute.e2e.ts` | Pause sends SIGSTOP and saves `paused`, Resume sends SIGCONT. Mute restarts the backend with `--silent` and saves `silent`; Unmute takes it out again. |
| `restart.e2e.ts` | B's backend is killed: the app forgets B at once. A backend left on A from outside the app is cleared by `app.restart()`, which starts A once with the same argv and doesn't bring B back. |
| `playlists.e2e.ts` | Create a playlist in the editor (`playlists`, `playlist_items`), keep it across a relaunch, apply it (`--playlist <name>`, written into Steam's `config.json` with the wallpapers' folders), stop it, delete it. |
| `settings.e2e.ts` | Launch on startup, Maximum FPS and Default scaling are saved, survive a relaunch, and reach the next backend (`--fps 30 --scaling fit`). The autostart entry's `Exec=` starts this binary, and turning the setting off removes it. |
| `missing-backend.e2e.ts` | With no `linux-wallpaperengine` on PATH, Apply opens the install dialog. Dismissing it leaves no backend, no saved screen and a working app. |

### The fixture: `e2e/fixture.ts`

`test` from `e2e/fixture.ts` runs every test on a `machine`, an `auto` fixture:

- `createTestEnv` builds the throwaway machine with `SAMPLE_WALLPAPERS` and two monitors. The runner's own `process.env` is left as it was; only the app gets `env.vars` (and `BROWSER=true`), through `electron.launch({ env })`. `@e2e-dev/electron` starts the app with only a few of the runner's variables and an empty `--user-data-dir`, so `library.db` and `settings.json` are in `machine.userData`.
- `machine.sql()` reads `library.db` with `node:sqlite`, `machine.settings()` reads `settings.json`, `machine.backends()` and `machine.backendsOn(screen)` list the live fake backends with their argv.
- After the test it closes the window, so the app quits as it does for a user and its backends die with it, then `dispose()` kills every process of the run by its marker and deletes the folders.
- `machineTest(options)` makes a `test` on another machine, such as `{ noBackend: true }`.
- `openDetails`, `applyFromDetails`, `applyWallpaper` and `settingRow` are the shared steps. A settings row is a `<div><span>Label</span>control</div>` whose control has no accessible name, so `settingRow` finds it by its label.

### Rules for an e2e test

- Assert what the user sees with roles and names, and what the app did from outside: the backend's argv and state, rows in `library.db`, files.
- Never call `electron.evaluate()`. The packaged app is built with the `EnableNodeCliInspectArguments` fuse off, so it has no main-process inspector. Don't pass `--user-data-dir`, `--inspect*` or `--remote-debugging-*`: the engine owns them.
- Wait with `expect` and `expect.poll`, never a fixed sleep.
- Name sidebar pages only by `Installed`, `Playlists`, `Displays` and `Settings`. The Workshop page is renamed (`Browse`, #186), so no test names it.
- Leave the system tray and minimize-on-close off at the end of a test, so closing the window quits the app.
- A test stays under a few seconds. Add one only for a path whose failure a user would hit at once; edge cases belong in the `*.test.ts` next to the code.

### In CI

`E2E tests` (`e2e.yml`) runs `bun run package`, then `xvfb-run -a bun run test:e2e`, and uploads the `.e2e` folder. `Distro tests` runs the same suite inside each distro's container. `E2E tests` runs on pull requests that change `src/**`, `packages/**`, `assets/**`, `index.html`, `electron-builder.yml`, `package.json`, `bun.lock`, `vite.config.mts`, `scripts/app.mjs`, `e2e/**`, `e2e.config.ts`, `test/helpers/**` or the workflow, apart from `*.test.ts` and `src/renderer/design/**`. A pull request that changes only docs, lint config, unit tests or the design page skips it. `Distro tests` runs only from the Release workflow or by hand. The Release workflow runs both and waits for them before publishing.

`scripts/ci/distro-smoke.sh <distro> <release dir> <output dir>` takes four steps in a clean container:

1. It installs the package and checks that the desktop entry's `Exec=` and `Icon=` resolve.
2. It launches the app as an unprivileged user under Xvfb, without `--no-sandbox`, and `smoke-app.mjs` drives it. It then checks that Chromium's sandbox is on: the main process has no `--no-sandbox`, and the renderer runs in a PID namespace of its own under a seccomp-bpf filter (`sandbox.txt`).
3. It checks that the autostart entry the app wrote starts the installed app, or the `.AppImage` file.
4. It runs the e2e suite against the installed binary, as the `tester` user (the host's UID), under `xvfb-run`, with the host's Node mounted at `/opt/node` and the checkout at `/repo`. The AppImage is extracted with `--appimage-extract` and run without `APPIMAGE`, so its updater stays off. The results are copied to `<output dir>/e2e`, which CI uploads with the distro's artifact.

## Writing a test

- Put it next to the code, in `<module>.test.ts`, and import from `vite-plus/test`.
- Test pure functions directly, with examples, properties or both.
- Test a service through `bootApp`, with the real services it uses. Do not export helpers from a service file, or add members to a service, just for a test.
- Do not use `vi.mock`, `vi.fn` or `vi.spyOn`. When something outside the app is needed, use the throwaway machine: a fake program in `bin`, a file in the Steam library, or a row in SQLite.
- Assert on what can be seen from outside: argv (`env.liveBackends()`), recorded calls (`env.calls('hyprctl')`), SQLite rows (`app.sql`), files, and return values.
- Prefer one property with an oracle (a small model of the rule) over many examples of the same rule. Use `fc.commands` and `fc.asyncModelRun` for stateful services.
- Wait for a process with `waitFor(env.liveBackends, …)`, never with a fixed sleep.
- If a run can leave processes behind, clean them up at the start of the next run, with `process.kill` on the pids from `env.liveBackends()`.

## Recipe for the PRs above this one

When rebasing onto this PR:

1. **Keep** unit tests that use no mocks. **Replace** a test that mocks a service (`vi.mock`, `vi.fn`, `vi.spyOn`) with one on the real service through `bootApp`, in the same file next to the code.
2. **Do not test the internals of `WallpaperService` or `WorkshopService`.** Test through `SupervisorService`, `WallpaperEngineRenderer`, `DatabaseService`, `PlaylistService`, `SteamProvider`, `SystemThemeService`, `CompatibilityService`, or the pure utils and contracts.
3. **Package owner lookups** (`pacman -Qo`, `dpkg -S`, `rpm -qf`): answer the guarded stub, and never run the real command.

   ```ts
   env.stub('pacman', [
     { args: '-Qo /usr/bin/linux-wallpaperengine', stdout: 'linux-wallpaperengine-git 1.0-1\n' },
   ])
   env.stub('dpkg', [{ args: '-S /usr/bin/linux-wallpaperengine', exitCode: 1 }])
   // then: expect(env.calls('pacman')).toEqual([['-Qo', '/usr/bin/linux-wallpaperengine']])
   ```

   An unanswered call fails with exit code 127, so a missing stub shows up as a failure and never as a real lookup. `pkexec` and `sudo` are guarded the same way.
4. **Backends**: use `env.spawn(commandLine)` for leftovers and decoys, and `env.screen()` for every screen name. Do not add a cleanup that matches by name.
5. **Fixtures** go next to the code that uses them, in a `fixtures/` folder.
6. **The e2e suite** goes through the window only, so a PR that removes `WallpaperService` or `WorkshopService` (#187, #190) should pass it unchanged. Run `bun run package && bun run test:e2e` before pushing; `bun run test` doesn't run it.
   - **A UI handle changed** (a button's name, a heading, a menu item): update its locator in `e2e/`, and the shared steps in `e2e/fixture.ts`.
   - **A new core path** (a new way to apply, stop or restore): add one test to the file of that area, or a new `e2e/<area>.e2e.ts`, through `test` from `e2e/fixture.ts`. Don't add an e2e test for an edge case a property already covers.
   - **A new host program the app runs**: give it a fake in `test/helpers/fake-commands.ts`, or add it to `GUARDED_COMMANDS`, so no test reaches the real one.

### Mocked tests replaced by this PR

| Deleted | Now covered by |
| --- | --- |
| `supervisor/supervisor.utils.test.ts`, `renderers/renderer.utils.test.ts` | `supervisor/supervisor.test.ts`, `wallpaper-engine/wallpaper-engine.test.ts` |
| `database/database.test.ts` | `database/database.migrations.test.ts` |
| `playlists/{playlist-runner,steam.utils}.test.ts`, `playlists/playlist-steam.integration.test.ts` | `playlists/playlist.test.ts`, `providers/steam/steam.test.ts` |
| `system-theme/system-theme.utils.test.ts` | `system-theme/system-theme.test.ts` |
| `rpc/electron.test.ts`, `rpc/routes/{display,playlist,settings,wallpaper}.test.ts` | The services behind them, in the tests above. |
| `wallpaper/wallpaper{,.utils}.test.ts`, `updater.test.ts` | Not replaced. `WallpaperService` is being removed (#187); the updater is covered by the AppImage self-update check in `Distro tests`. |

These files were rewritten in place on real services: `supervisor.test.ts`, `database.migrations.test.ts`, `playlist.test.ts`, `steam.test.ts`, `wallpaper-engine.test.ts`, `compatibility.test.ts` and `system-theme.test.ts`.
