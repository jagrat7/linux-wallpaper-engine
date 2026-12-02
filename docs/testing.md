# Testing

The app is tested from the outside of its services. A test checks what a user or another program can see: the backend's command line, the processes left running, the rows in SQLite, the files on disk and the values a service returns. Tests do not mock one service to test another.

## The three layers

| Layer | Where | What it runs | Status |
| --- | --- | --- | --- |
| 1. Properties and integration | `test/properties/*.test.ts` | The real Effect services in the test process, on a throwaway machine (`test/helpers/`). [fast-check](https://fast-check.dev) generates the input. | This PR |
| 2. End to end | `test/e2e/` | The built app as a child process, on the same throwaway machine (`env.vars`). | Next PR |
| 3. UI | Bombadil | Explores the window of the layer-2 app. | Later PR |

`bun run test` runs layer 1, plus the tooling tests in `dev/` and `scripts/`, and finishes in a few seconds. Layers 2 and 3 reuse `createTestEnv` so all three run on the same machine.

## Running

```bash
bun run test                                     # every suite, the default number of runs
FAST_CHECK_SCALE=20 bun run test test/properties # 20 times the runs, and 20 times the timeouts
FAST_CHECK_SEED=-123 FAST_CHECK_PATH="4:1:0" bun run test test/properties/supervisor-model.test.ts
```

When a property fails, fast-check shrinks the input to a small counterexample. It prints the shrunk input with its `seed` and `path`. Pass those back as `FAST_CHECK_SEED` and `FAST_CHECK_PATH` to replay that exact case. The logs of passing tests are hidden (`silent: 'passed-only'`), but a failing test prints its own.

Pass `params(runs)` to every `fc.assert`, and `timeout(ms)` to any slow `it`. Both come from `test/helpers/arbitraries.ts`, and both scale with `FAST_CHECK_SCALE`.

## The throwaway machine: `test/helpers/`

| File | What it gives |
| --- | --- |
| `test-env.ts` | `createTestEnv(options)` builds a machine in a temporary folder:<br>• HOME and the four `XDG_*_HOME` folders<br>• the app's userData folder and `library.db` path<br>• a Steam library<br>• a `bin` folder that is the **only** entry on PATH<br>It sets these in `process.env` until `dispose()`. `env.vars` holds the same variables for a child process. |
| `fake-commands.ts` | The fake programs in `bin`:<br>• `linux-wallpaperengine`, which records its argv and stays alive (`exec -a … sleep`), so SIGTERM, SIGSTOP and SIGCONT behave as they do for the real one<br>• `xrandr` and `hyprctl` with the monitors you choose<br>• the `gdbus` portal<br>• `writeStub` for any other command<br>Also `liveBackends`, `waitFor`, `spawnRunProcess` and `killRunProcesses`. |
| `steam-library.ts` | `createSteamLibrary(root, wallpapers)` writes Workshop folders, presets, the assets folder, Wallpaper Engine's `config.json` and `libraryfolders.vdf`. A wallpaper's `project.json` can be valid, missing or corrupt. |
| `app.ts` | `bootApp(env)` loads fresh copies of the main-process modules (`vi.resetModules()`) and opens the database as main does at launch. `app.load('supervisor')` returns that module. `app.sql` runs raw SQL, `app.seedLibrary` saves wallpaper rows, and `app.quit()` shuts down as the app does. Booting again is a relaunch. |
| `electron.ts` | The `electron` module in tests (a `test.alias` in `vite.config.mts`). `app.getPath('userData')` is the machine's userData folder. |
| `arbitraries.ts` | `params`, `timeout` and the shared generators: `workshopId`, `anyTitle`, `wallpaperOverrides`, `hex6`. |
| `engine-flags.ts` | `engineFlags(overrides, settings)`: the backend flags the settings and overrides give, as the documented rules say. Tests compare argv against it. |

### Safety rules the helpers enforce

- **The PATH is hermetic.** PATH holds only the run's `bin` folder. A few host tools are linked into it (`bash`, `sh`, `env`, `sleep`, `cat`, `pkill`, `du`, `file`, `ffprobe`). A real `linux-wallpaperengine` can never be found from a test.
- **Dangerous commands are guarded.** Every command in `GUARDED_COMMANDS` is a stub that fails with exit code 127 until a test answers it: `pkexec`, `sudo`, the package managers, `flatpak`, `nix` and the other wallpaper tools. No test runs a package manager, asks for a password or starts a real renderer.
- **Each run has its own marker.** Every fake process carries `LWE_TEST_RUN=<crypto.randomUUID()>` in its environment. Cleanup (`dispose`, `killRunProcesses`) reads `/proc/<pid>/environ` and kills only processes with this run's id. **Never `pkill` by a name or by a marker shared between runs**: two test runs, a dev instance and the user's real wallpaper can all be alive on the same machine.
- **Screen names are unique.** `env.screen('DP-1')` returns a name such as `T1a2b3c4d-DP-1`. The app kills backends with `pkill -f … --screen-root <screen>`, so a test that uses real screen names could stop a real wallpaper.
- **Decoys prove nothing else gets killed.** The supervisor test also starts a backend on a lookalike screen (`DPx1`), one on `HDMI-A-10`, a windowed backend and an unrelated process that mentions `--screen-root`. It checks after every step that all of them are still alive.

### Fixtures

The legacy JSON fixtures moved from `src/main/services/database/fixtures/` to `test/fixtures/legacy-json/`:

- `active-wallpapers.json`
- `steam-config.json`
- `wallpaper-overrides.json`

`test/properties/database-migrations.test.ts` imports them as golden files. It also generates its own legacy files.

## The suites

| File | Covers |
| --- | --- |
| `supervisor-model.test.ts` | A model-based test (`fc.commands`) of `SupervisorService` with the Wallpaper Engine renderer. The commands are:<br>• apply on one or several screens, shared or separate<br>• sound on and off<br>• pause and resume<br>• stop one screen or all<br>• a backend that dies on its own<br>• a relaunch that restores the saved screens and kills leftover backends<br>After each step, it checks the model against `screens()`, the live fakes and their argv, the `screen_state` rows and the decoys. |
| `database-migrations.test.ts` | The migrations and the legacy JSON imports. It uses the fixtures and generated files: unicode, Windows paths, junk entries, fractional times, and screens playing playlists. It checks:<br>• the imports are idempotent<br>• corrupt or missing files are handled<br>• transactions roll back<br>• a backup is made before pending migrations<br>• a damaged database file is refused |
| `playlists-steam.test.ts` | The Steam provider over a generated library. `PlaylistService` CRUD as a model, with ordering, refusals, overrides and relaunch. The playlist runner's command line, and its merge into Steam's `config.json`. |
| `renderer-args.test.ts` | The renderer's argv for generated options, saved overrides, `assetsDir` and debug mode. A backend that exits early is recorded as broken. `settingsToArgs` must equal `engineFlags`. |
| `compatibility.test.ts` | `CompatibilityService` marks and scans as a model, with generated backend output classified by the contract's patterns. |
| `system-theme.test.ts` | Omarchy `colors.toml`, Hyprland conf with sourced files and variables, the precedence between theme sources, and the portal. |
| `domain.test.ts` | Pure rules: wallpaper keys, version ordering, `project.json` properties and `--page`. |
| `rpc-schemas.test.ts` | Effect RPC over a real `MessagePort`: echo, undefined fields, typed errors, an isolated dying handler and streams. Also the shared schemas: `SettingsUpdate` and `ScreenTarget`. |

## Writing a test

- Put it in `test/properties/<area>.test.ts`, in kebab-case, and import from `vite-plus/test`.
- Use the real services through `bootApp` and their public entry (`src/main/services/<dir>/<dir>.ts`; `local/no-server-deep-imports` enforces this). Do not export helpers from a service file, or add members to a service, just for a test.
- Assert on what can be seen from outside: argv (`env.liveBackends()`), recorded calls (`env.calls('hyprctl')`), SQLite rows (`app.sql`), files, and return values. Pure functions in utils and contracts can be imported directly.
- Prefer one property with an oracle (a small model of the rule) over many example tests. Use `fc.commands` and `fc.asyncModelRun` for stateful services.
- Wait for a process with `waitFor(env.liveBackends, …)`, never with a fixed sleep.
- If a run can leave processes behind, clean them up at the start of the next run, with `process.kill` on the pids from `env.liveBackends()`.

## Recipe for the PRs above this one

Each PR in the stack still has its own `*.test.ts` files next to the source. When rebasing onto this PR:

1. **Delete** each unit test that mocks a service, or that tests a private helper through a deep import. For each behavior it covered that is still in the code, **add** a property or integration test under `test/properties/` that goes through a public service or a pure util. Keep the tooling tests in `dev/` and `scripts/`.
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
4. **Fake backends**: use `env.spawn(commandLine)` for leftovers and decoys, and `env.screen()` for every screen name. Do not add a cleanup that matches by name.
5. **Fixtures**: put them under `test/fixtures/<area>/`, not next to the source.

### Unit tests deleted by this PR

| Deleted | Now covered by |
| --- | --- |
| `src/main/services/supervisor/supervisor{,.utils}.test.ts` | `supervisor-model.test.ts` |
| `src/main/services/renderers/renderer.utils.test.ts`<br>`src/main/services/renderers/wallpaper-engine/wallpaper-engine{,.utils}.test.ts` | `supervisor-model.test.ts`, `renderer-args.test.ts` |
| `src/main/services/database/database{,.migrations,.utils}.test.ts` | `database-migrations.test.ts` |
| `src/main/services/playlists/{playlist,playlist-runner,playlist.utils,steam.utils}.test.ts`<br>`src/main/services/playlists/playlist-steam.integration.test.ts`<br>`src/main/services/providers/steam/steam.test.ts` | `playlists-steam.test.ts` |
| `src/main/services/compatibility.test.ts` | `compatibility.test.ts` |
| `src/main/services/system-theme/{system-theme,system-theme.utils}.test.ts`<br>`src/main/services/system-theme/providers/{hyprland,omarchy}.test.ts` | `system-theme.test.ts` |
| `packages/contracts/src/utils/wallpaper-key.test.ts`<br>`src/main/utils/{version,wallpaper-properties,launch}.test.ts` | `domain.test.ts` |
| `src/main/utils/rpc.test.ts`<br>`src/main/rpc/electron.test.ts`<br>`src/shared/rpc/settings.test.ts` | `rpc-schemas.test.ts` |
| `src/main/rpc/routes/{display,playlist,settings,wallpaper}.test.ts` | The services behind them, in the suites above. The routes over a real window are layer 2. |
| `src/main/services/wallpaper/wallpaper{,.utils}.test.ts`<br>`src/main/services/workshop/workshop.utils.test.ts`<br>`src/main/services/updater.test.ts`<br>`src/renderer/lib/utils.test.ts` | Not replaced. `WallpaperService` and `WorkshopService` are being removed (#187, #190). The updater and the renderer utils belong to layer 2 and layer 3. |
