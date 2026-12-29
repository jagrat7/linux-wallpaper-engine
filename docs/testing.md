# Testing

Tests run the real code. A test of a service uses the real service, with the real services it depends on, real SQLite and real files. No service is mocked to test another. A test checks what can be seen from outside: the command line the backend gets, the processes left running, the rows in SQLite, the files on disk and the values a service returns.

Each test sits next to the code it covers, as `<module>.test.ts`. Plain unit tests with hand-picked examples and [fast-check](https://fast-check.dev) properties with generated input share the same file.

## Where tests run

| Run | What | When |
| --- | --- | --- |
| `bun run test` | Every `*.test.ts`, in a few seconds. Services run against the fake programs below. | Pull requests (`Checks`) and every release |
| `bun run test:backend` | `wallpaper-engine.backend.test.ts` against the real `lovely`, on a virtual X display with software OpenGL. Skipped without `LWE_REAL_BACKEND`. | Release only (`Backend tests`), or by hand on a branch |
| `bun run test:e2e` | The e2e suite in `e2e/*.e2e.ts`: the packaged app, driven through its window, on the same throwaway machine. Needs `bun run package` first. `bun run test` never runs it. | Pull requests that change the app or the suite (`E2E tests`), every release, and by hand |
| `Distro tests` | Builds each package, then installs, launches and checks it on Debian, Fedora, Arch and the AppImage, and runs the e2e suite against the installed app. | Release only, or by hand on a branch |
| `bun run test:bombadil` | The UI checks in `bombadil/ui.bombadil.ts`: [Bombadil](https://github.com/antithesishq/bombadil) clicks, types and navigates at random in the packaged app's window, on the same throwaway machine, for 90 s. Needs `bun run package` first. `bun run test` never runs it (`bombadil/**` is excluded in `vite.config.mts`). | Pull requests that change what the window shows (`UI checks`), every release, and by hand |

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
| `test-env.ts` | `createTestEnv(options)` builds a machine in a temporary folder:<br>• HOME and the four `XDG_*_HOME` folders<br>• the app's userData folder and `library.db` path<br>• a Steam library<br>• a `bin` folder that is the **only** entry on PATH<br>It sets these in `process.env` until `dispose()`. `env.vars` holds the same variables for a child process.<br>`createChildTestEnv(options)` builds the same machine and leaves `process.env` alone, for the packaged app in the e2e suite and the UI checks. |
| `fake-commands.ts` | The programs in `bin`:<br>• a fake `lovely` that records its argv and stays alive (`exec -a … sleep`), so SIGTERM, SIGSTOP and SIGCONT behave as they do for the real one. A wallpaper folder can make it write stderr (`backend-stderr.txt`) and die (`backend-exits`). `--help` prints the real help of our fork's 1.2.0 release (`src/main/services/backends/fixtures/lovely-help.txt`) and exits, as the real one does, so the app's check that a backend starts never leaves one running, and its version check passes. In real mode `--help` reaches the real program.<br>• `BACKEND_HELP`: the help texts in `backends/fixtures/`, and `printText`, the bash that prints one from a fake<br>• `writeFakeSwaybg`, a `swaybg` in place of its guarded stub: it records its argv and stays alive like the fake backend, so `liveBackends` lists it as `swaybg <args>`, prints swaybg's real help, and dies at once on an `--image` holding `exit-early`<br>• `writeFakeAwww`, an `awww` and `awww-daemon` in place of their guarded stubs: the daemon records its argv and environment and stays alive in its namespace (`awww-daemon.fail` in the log folder makes it exit at once, saying why); the client needs that daemon, prints `awww img --help` (with `--no-cache` by default, or the 0.12.1 help), refuses `img --no-cache` when its help lacks it, fails an image holding `exit-early`, and logs each draw and clear for `awwwShown`<br>• `xrandr` and `hyprctl` with the monitors you choose<br>• the `gdbus` portal<br>• `writeStub` for any other command: per argv, what it writes, its exit code, and a `script` of bash it runs before it exits, such as a fake installer writing a backend<br>Also `liveBackends`, `waitFor`, `spawnRunProcess` and `killRunProcesses`. |
| `steam-library.ts` | `createSteamLibrary(root, wallpapers)` writes Workshop folders, presets, the assets folder, Wallpaper Engine's `config.json` and `libraryfolders.vdf`. A wallpaper's `project.json` can be valid, missing or corrupt. `SAMPLE_WALLPAPERS` are the three wallpapers of the e2e suite and the UI checks. |
| `app.ts` | `bootApp(env)` builds a new app runtime (`makeAppRuntime` in `src/main/runtime.ts`) from fresh copies of the main-process modules (`vi.resetModules()`), and opens the database as main does at launch. `app.service(SupervisorService)` returns that runtime's service, `app.run(effect)` runs an Effect on it (a service member that does I/O returns an Effect: `await app.run(supervisor.dispatch(command))`), and `app.runtime` goes to code that takes one, such as `inProcessCaller` from `rpc.ts`. `app.sql` runs raw SQL, `app.seedLibrary` saves wallpaper rows, and `app.quit()` shuts down as the app does, by disposing the runtime, so each layer's finalizers run: the backends are killed and the database closes. Booting again is a relaunch.<br>`bootApp(env, { layer })` runs the services with `layer` in place of what the runtime gives them: `TestClock.layer()` (from `effect/testing`) for a clock the test moves with `app.run(TestClock.adjust(ms))`, so a `Schedule`, `Effect.sleep` or `Stream.debounce` in a service waits on it, or `ConfigProvider.layer(...)` for environment variables the machine doesn't set. Time read off that clock starts at 0, the database's import times too. Code still written with `setTimeout` keeps real time.<br>`onInvalidate(runtime, onKey)` calls `onKey` with each key the services announce (`InvalidationService.subscribe`, a stream), from before it returns until the function it returns is called or the runtime is disposed. |
| `rpc.ts` | `inProcessCaller(group, handlers, runtime)` calls a group's handlers in the test's process on `runtime`, as the tray does (`src/main/rpc/client.ts`, ADR 0007), and answers each call with a promise of its result: `const call = inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime)`, then `await call('wallpaper.setWallpaper', payload)`. Import it with `await import('#test/helpers/rpc')` beside the fresh handlers a test loads. |
| `electron.ts` | The `electron` module in tests (a `test.alias` in `vite.config.mts`), because `electron-store` will not load outside Electron. `app.getPath('userData')` is the machine's userData folder, and `shell.trashItem` moves a file into the machine's trash (`trashFolder()`, `$XDG_DATA_HOME/Trash/files`). |
| `steamworks.ts` | The `steamworks.js` module in tests (a `test.alias` too): a Steam Workshop in memory. `fakeSteam()` holds its items, whether Steam runs, the subscribes and downloads asked of it, and each download's progress and item state. `resetFakeSteam()` empties it. |
| `wallhaven.ts` | `startFakeWallhaven()` serves a fake Wallhaven on 127.0.0.1 and stubs `fetch` (`vi.stubGlobal`), so wallhaven.cc and its image hosts reach it and every other host is refused. It answers searches 24 a page, filtered by their query as the API documents (`searchModel` gives the expected matches), `/w/<id>` with tags and uploader, and the images. A test can queue `troubles` (429 with any `Retry-After`, a hang, a body that stalls, a dropped connection, bad JSON, a wrong shape, a huge page), fail or hold images, and set `clock` so the server counts calls against the 45-a-minute limit by the test's clock. `fakeCatalog` generates catalogs. |
| `index-catalogs.ts` | `startFakeCatalogs()` serves dharmx and bjarneo on 127.0.0.1 and stubs `fetch` (`vi.stubGlobal`), so raw.githubusercontent.com and bjarneo's object storage reach it and every other host, wsrv.nl included, is refused. Each catalog's index is generated from its `files` in the catalog's own format (dharmx's `docs/manifest.json`, bjarneo's `wallpapers.json`, with `padding` for its colour themes), with an ETag and a 304 for a matching `If-None-Match`. It serves dharmx's images from the repository and bjarneo's images and previews from its storage, each a PNG header with the file's real size. A test can queue `troubles` for the next index request (a status, a hang, a stall half way, a dropped connection, bad JSON, a wrong shape, an empty index), and fail, stall or hold images. `fakeFiles` generates indexes with unicode names, unsafe and hidden paths, videos and other files the app must leave out, and, in dharmx, a path listed twice. |
| `paced-clock.ts` | `pacedClock(start)` gives `bootApp` a clock the test moves for what takes minutes, such as a playlist's interval (`app.run(TestClock.adjust(ms))`), while a wait under a second, such as a killed backend's grace, passes in real time. `suspend(ms)` moves the time read and no wait, as a suspended machine does. |
| `test-clock.ts` | `clockedRuntime({ start, timeoutMs })` runs a remote on Effect's `TestClock`, for the tests that move time by hand: the rate limit, 429 backoff, the cache, the saved index's age and outages. `make` builds the remote in a scope `dispose` closes, `advance(ms)` moves the clock, and `requests` holds when each request went out by it. `run(effect)` drives the clock as these tests' own clock did: a wait the code asks for jumps the clock to its end at once, never past a request still in flight, and a request's timeout (`timeoutMs`) runs out only in a run that passes `expire`, once the request has hung that long in real time (at least 300 ms), as a hang or a stall needs. One run at a time: concurrent calls run as one effect, with `Effect.all`. |
| `github-releases.ts` | `startFakeReleases()` serves GitHub for the backends the app downloads from a release (`Backend.packages.release`, ADR 0017) on 127.0.0.1 and stubs `fetch` (`vi.stubGlobal`), so api.github.com and github.com reach it and every other host is refused. `publish(repo, command, release, build)` makes a real `tar.gz` with one top folder holding a bash `<command>` (by default printing the real help), and answers `/repos/<repo>/releases/latest` with it and its `.sha256`. A release can lack the archive or the checksum, or list a wrong checksum; `unpublish` makes the API answer 404; `hold` stops every archive half way until `release`. `requests` lists the paths asked for. |
| `models.ts` | `puppetMdl` and `squareMdl` build small `.mdl` files, a puppet with two animations and a flat 3D model, as Wallpaper Engine's compiler writes them. `writeModelFile` and `writeMaterial` put one, and the material and picture it uses, in a project folder. `packScene` packs files into a `scene.pkg`. |
| `network.ts` | `blockNetwork()` starts a proxy on 127.0.0.1 that answers every request with 403 and records its `host:port` (`attempts()`). Its `vars` (`NODE_USE_ENV_PROXY=1`, `HTTPS_PROXY`, `HTTP_PROXY` and their lowercase forms, `NO_PROXY` for localhost) send the packaged app's main-process `fetch` and Chromium's own requests there. The e2e fixture and the UI checks start the app with them. |
| `arbitraries.ts` | `params`, `timeout` and the shared generators: `workshopId`, `anyTitle`, `wallpaperOverrides`, `hex6`. |
| `engine-flags.ts` | `engineFlags(overrides, settings)`: the backend flags the settings and overrides give, as the documented rules say. Tests compare argv against it. |

### What is still a stand-in, and why

- **`lovely`** is a fake in `bun run test`, so pull requests stay fast. `bun run test:backend` runs the real one before each release. With `createTestEnv({ realBackend })`, the fake records its argv and then becomes the real program, keeping its pid and run marker. The real program needs an assets folder but not Wallpaper Engine's own assets: the test library's empty one is enough for a video wallpaper. It also needs `XDG_SESSION_TYPE` to pick X11 or Wayland.
- **`xrandr`, `hyprctl` and `gdbus`** are fakes, so a test chooses the monitors and the desktop portal's answers.
- **`electron`** is a stand-in module, because main-process code runs outside Electron in tests.
- **`steamworks.js`** is a stand-in module, because the real one is a native client of the Steam app on the machine: a test could browse, subscribe and download as the user. Whether Steam runs is what a test's `pgrep` stub answers.
- **`pkexec`, `sudo` and the package managers** are stubs that fail until a test answers them. The install tests answer them with what the real ones write and a `script` that writes a fake `lovely`.

### Safety rules the helpers enforce

- **The PATH is hermetic.** PATH holds only the run's `bin` folder. A few host tools are linked into it (`bash`, `sh`, `env`, `sleep`, `cat`, `pkill`, `du`, `file`, `ffprobe`, `tar` and `gzip`, which unpack a downloaded backend, and `cp`, which links a preview's copy). `bootApp` puts the app's folder of downloaded backends ahead of it, as `main.ts` does (`withReleaseFolders`). A real `lovely` elsewhere on the machine can never be found from a test.
- **Steam is never reached.** `steamworks.js` resolves to `test/helpers/steamworks.ts` in every test.
- **Wallhaven is never reached.** A test that browses or downloads from Wallhaven starts the fake in `test/helpers/wallhaven.ts` first; its `fetch` stub refuses any host but the fake's.
- **GitHub, bjarneo's storage and wsrv.nl are never reached.** A test that browses or downloads from dharmx or bjarneo starts the fake in `test/helpers/index-catalogs.ts` first, and one that installs `lovely` from its release starts `test/helpers/github-releases.ts`; each `fetch` stub refuses any host but the fake's.
- **The packaged app never reaches the internet.** The e2e suite and the UI checks start it behind `blockNetwork()`, so the update check (`api.github.com`), the catalogs (wallhaven.cc, raw.githubusercontent.com) and Chromium's component updater are refused on the machine. Without it, every run called GitHub's API.
- **Dangerous commands are guarded.** Every command in `GUARDED_COMMANDS` is a stub that fails with exit code 127 until a test answers it: `pkexec`, `sudo`, the package managers, `flatpak`, `nix`, the other wallpaper tools and `ps`. No test runs a package manager or asks for a password.
- **Each run has its own marker.** Every fake process carries `LWE_TEST_RUN=<crypto.randomUUID()>` in its environment. Cleanup (`dispose`, `killRunProcesses`) reads `/proc/<pid>/environ` and kills only processes with this run's id. **Never `pkill` by a name or by a marker shared between runs**: two test runs, a dev instance and the user's real wallpaper can all be alive on the same machine.
- **Screen names are unique.** `env.screen('DP-1')` returns a name such as `T1a2b3c4d-DP-1`. The app kills backends with `pkill -f … --screen-root <screen>`, so a test that uses real screen names could stop a real wallpaper.
- **Decoys prove nothing else gets killed.** The supervisor test also starts a backend on a lookalike screen (`DPx1`), one on `HDMI-A-10`, a windowed backend and an unrelated process that mentions `--screen-root`. It checks after every step that all of them are still alive.

### Fixtures

- `src/main/services/database/fixtures/`: the legacy JSON files (`active-wallpapers.json`, `steam-config.json`, `wallpaper-overrides.json`) the migration test imports as golden files.
- `src/main/services/renderers/wallpaper-engine/fixtures/video-wallpaper/`: a 3-second, 4 KB test-pattern video wallpaper for the real backend.
- `src/main/services/remotes/index-catalog/dharmx/fixtures/manifest.json` and `bjarneo/fixtures/wallpapers.json`: short excerpts of the real indexes, `dharmx/walls`' `docs/manifest.json` and `bjarneo/wallpapers`' `wallpapers.json`, recorded with dharmx's MP4 and WebP files so the parsers are checked against the real formats. The service tests generate their indexes instead.
- `src/main/services/backends/fixtures/`: `lovely --help` as our fork's 1.5.0 release prints it (`lovely-help.txt`) and as upstream's argparse prints it (`ApplicationContext.cpp`, `linux-wallpaperengine-help-upstream.txt`, without `--headless` and `--frame-stream`), `awww img --help` as clap prints it, as 0.12.1 (`awww-img-help.txt`) and as later builds with `--no-cache` (`awww-img-help-no-cache.txt`), and `swaybg --help` from the `usage` string of swaybg's `main.c`, as 1.0 to 1.2.0 print it (`swaybg-help-1.0.txt`) and as 1.2.1 and 1.2.2 do, with argument names (`swaybg-help-1.2.2.txt`). The version check's examples read them, the fake backend prints the first, and the fake swaybg the swaybg ones.

## The service tests

| File | Covers |
| --- | --- |
| `supervisor/supervisor.test.ts` | A model-based test (`fc.commands`) of `SupervisorService` with the Wallpaper Engine renderer. The commands are:<br>• apply on one or several screens, shared or separate<br>• the sound setting on and off, then a `restart`<br>• pause and resume<br>• stop one screen or all<br>• a backend that dies on its own<br>• a relaunch whose `restart` brings back the saved screens and kills leftover backends<br>After each step, it checks the model against `screens()`, the live fakes and their argv, the `screen_state` rows and the decoys. It also checks which screens a command means: a placement naming none goes on every connected monitor as one backend, and window mode puts every screen into one window on `restart`, takes any later show into it, stops it with any screen named, and clears it when turned off. And quitting mid-command: disposing the runtime (`app.quit()`) cuts the running command short and the waiting ones never run, each failing as quitting, and the saved screens stay for the next launch. |
| `database/database.migrations.test.ts` | The migrations and the legacy JSON imports, with the fixtures and generated files: unicode, Windows paths, junk entries, fractional times, and screens playing playlists. It checks that imports are idempotent, corrupt or missing files are handled, transactions roll back, a backup is made before pending migrations, and a damaged database file is refused. Times the import sets are read off the real clock. |
| `providers/provider.test.ts` | The library over a Steam library whose folders come and go: what is on disk now, `findWallpapers` in the order asked, history kept while a wallpaper is off disk, `claimWallpaper` by folder, overrides saved, cleared and read as none when mistyped, and the random pick away from what the screens show. |
| `providers/steam/steam.test.ts` | The Steam provider over a generated library, its cache and its change announcements. |
| `providers/local/local.test.ts` | The local provider (ADR 0011) through `provider.mutate`, `wallpaper.getWallpapers`, `settings.get`, `wallpaper.setWallpaper` and `wallpaper.remove`, on real folders under the machine's HOME. A model-based test (`fc.commands`) writes, deletes, renames and links files with generated names (unicode, shell characters, a folder name ending in a space), some of them unreadable, and adds and removes folders as a path, with a slash, with `~` or as a file in them; after each step the library lists every readable image under the added folders once, by its path. The watcher notices adds, deletes and renames without Refresh. Applying runs the fake swaybg with `--output <screen> --image <file> --mode fill`. By example: the trash, refusals, status for folders it cannot read (a change of status alone announces `wallpaper.getWallpapers`, so Settings updates), depth 8, folder links and loops, a watch that goes on past unreadable files in a new folder, 3000 images, the folder list across `settings.reset` and a relaunch, and `wallpaper.random`, which leaves images out in window mode and says its pick was an image when the image backend is missing. |
| `playlists/playlist.test.ts` | `PlaylistService` CRUD as a model, with ordering, refusals, overrides and relaunch. |
| `rotation/rotation.test.ts` | Playlists playing (ADR 0006), through the playlist, wallpaper and settings routes, on `pacedClock`. A model-based test starts, waits, steps, pauses, edits, stops, applies over, quits and crashes at random on two screens; after each step the live backends' argv, whether SIGSTOP holds them, the `playlist_rotations` rows and `playlist.active` match a toy version of the rules, and every playlist screen has a backend of its own. By example: refusals and the missing-backend answer; Wallpaper Engine items and images in one playlist, with the playlist's overrides on both; a kill between saving a switch and showing it; shuffles across the wrap; missing files, failed starts and their backoff over a relaunch; window mode on and off; the screen an older release left on `--playlist`; suspend; a caller that goes away. |
| `remotes/steam/steam.test.ts` | The Steam remote through its RPC routes, on the stand-in `steamworks.js`: every page of a filtered catalog, walked by cursor, gives exactly the matching items; a preview gives at most `limit` and no cursor; search. Steam unavailable until it starts, connecting by itself, noticing it exit, and never initializing again. A found Steam process is looked up again only once it is gone or its pid is another program's. Downloads subscribe, report progress until installed, and unsubscribe on remove; an id that is not a Workshop id is refused. Only remotes this version has answer, as the providers' `hasRemote` says. |
| `remotes/wallhaven/wallhaven.test.ts` | The Wallhaven remote and provider (JAG-230) against the fake Wallhaven. Through the RPC routes: every page of a generated catalog, with generated filters, search and sort, gives exactly the SFW matches, 24 at most a page, each once; filter values Wallhaven does not list are never sent and `purity` is always `100`; home sections keep their limit; items show the large thumbnail; a dropped connection, a 5xx, bad JSON or a wrong shape is `RemoteUnavailable`, announced. On a clock the test moves: never over 45 calls a minute, one after another or at once; 429 backoff by `Retry-After` or doubling, then a minute's pause; the 10-minute cache and shared requests; one random seed across pages; outages that double up to 5 min; a call that hangs or stalls gives up after its timeout; a page of 6000 shows 24. Downloads on the booted app: originals beside their `.meta`, in the library with the file as its own thumbnail, removed through `wallpaper.remove`; progress while an image is held; the watcher announcing a landed download; a download taken back, a failed image and an unknown id leave nothing; invalid ids are refused without a call; applying runs the fake swaybg. |
| `remotes/index-catalog/index-catalog.test.ts` | dharmx and bjarneo (JAG-231, ADR 0012), the remotes and their providers, against the fake catalogs. Through the `remote.*`, `provider.mutate` and `wallpaper.*` routes: every page of a search, filtered and sorted, walked by cursor or by page number (a cursor it can't read is the first page), gives exactly the images the generated index lists that match, each once, 48 at most a page; unsafe and hidden paths, videos and other files left out, GIFs and WebP kept, a path listed twice shown once; the filters and home sections drawn from the index, each section's limit, and `remote.controls` announced when the index changes; previews: bjarneo's own, dharmx's through wsrv.nl at 640 px, each naming that image, and no image loaded to browse. On a clock the test moves: the saved index over time, as a model (kept 30 minutes across relaunches, then checked with its ETag, and a change taken); with no saved index, an outage after any failure (a hang or a stall past the idle timeout, bad JSON, a wrong shape and an empty index included) that doubles up to 5 minutes and ends only on a readable index; with one, browsing it through any failure; a 35 MB bjarneo index saved in under 2 MB. Downloads on the booted app: `downloads/<id>/<path>` with their details, the `<id>:<path>` library rows, removed through the remote; progress while an image is held; the watcher announcing a landed download; a download taken back, failed, stalled or dropped leaving nothing; refused ids and folder actions; a file put where the download folder goes while the app runs (unavailable, then the folder made and watched again once it goes); an image put in by hand; applying runs the fake swaybg. |
| `renderers/wallpaper-engine/wallpaper-engine.test.ts` | The renderer's argv for generated settings (window size included), saved overrides, `assetsDir` and debug mode, from a screen item that names its wallpaper by id only. A backend that exits early is recorded as broken. A build whose help lacks generated required flags is refused as `unusable-backend` through the supervisor, starts no backend, keeps its saved screen and shows it again once updated; a missing one is `missing-backend` with the install dialog's message (JAG-269). Through `wallpaper.setWallpaper`, Apply returns that message for an unusable build and sets `missingBackend` only for a missing one, so the install dialog opens for that one alone. |
| `renderers/image/image.test.ts` | Still images with swaybg (ADR 0010) beside Wallpaper Engine projects, through the supervisor. A model-based test (`fc.commands`) applies images and projects to screens, shared or not, pauses, stops, restarts, kills a backend and relaunches with leftovers, then checks the supervisor's screens, the live fakes (one swaybg per screen, a paused image never stopped), the saved rows, and decoys: the compositor's own swaybg on a managed screen, swaybgs on lookalike screens, and an image a regular expression would match. Also swaybg's argv for generated scaling settings, overrides and debug mode; a swaybg whose help (either fixture) lacks generated flags refused as `unusable-backend`, its screen kept and shown again once updated; a missing one, an image it cannot show and window mode refused, leaving the other screens alone. |
| `renderers/wallpaper-engine/wallpaper-engine.daemon.test.ts` | One daemon for every screen (ADR 0018), through the supervisor, on the fake daemon (`test/helpers/fake-engine-daemon.mjs`, used with `createTestEnv({ wayland: true })`), which speaks the socket and keeps what each screen shows. Generated shows, stops, pauses and resumes against a model; which settings change live and which load again; a wallpaper that cannot load or crashes the daemon; a daemon that dies once, then again. |
| `renderers/awww/awww.test.ts` | awww (ADR 0013) beside swaybg and Wallpaper Engine, through the supervisor and the `settings.*` and `wallpaper.*` routes, on the fake `awww`. A model-based test (`fc.commands`) applies images and projects to all or one screen, stops screens, switches `imageRenderer` (announcing the catalog, Wallpaper Engine pids kept), kills the daemon and relaunches with leftovers. After each step it checks one daemon in the app's own namespace (`wallpaperx-<sha8>`) with its own cache, the exact `img` calls, an environment without `AWWW_*`, `INVERT_Y` or `NOTIFY_SOCKET`, the saved rows, and decoys left running: the user's `awww-daemon`, other and lookalike namespaces, `swww-daemon` and a swaybg. Also `img` args for generated scaling and debug mode, `--no-cache` only where the help lists it, the cache folder emptied and `~/.cache/awww` untouched, `unusable-backend`, `missing-backend` and a daemon that exits at once, an unreadable image, a released screen cleared to transparent or faded over, pause and window mode, and its own leftover daemon replaced while another copy's (`wallpaperx`, or another cache folder's hash) is left alone. And `detectRenderers` for generated swaybg and awww states, sessions, choices and running tools, against an oracle: options, active renderer, fallback, `accepts`, and the image providers' backend. For each option, the Renderer row in Configure (`rendererSetup`, `rendererProblem`, `backendOrigin`), and that Wallhaven, dharmx, bjarneo and Local folders give one button and problem, from the active renderer. |
| `renderers/renderer.utils.test.ts` | `backendRefusal` for a missing, unusable, broken and working backend. The wallpaper tools from `ps` (a stub): generated process tables with lookalikes, noise lines and the app's own children, Omarchy's swaybg and shell named as such, the app's own awww daemon (`wallpaperx-<sha8>`) left out while other namespaces are named, and the warning text; an empty list without `ps`; and decoys this run starts with `env.spawn` (an "app" with its own swaybg, and this copy's leftover awww daemon, among them), none of them stopped. |
| `renderers/wallpaper-engine/wallpaper-engine.backend.test.ts` | The real backend plays the test video in a window and on a screen, and pauses, resumes and stops. The probe tells a wallpaper that plays from one it cannot load. |
| `backends/backend.test.ts` | `BackendService`. Lovely's own backend downloads our fork's release (ADR 0017), so the package-manager tests use `PACKAGED_ENGINE` (`fake-commands.ts`), a `-git` build as if package managers held it. Against the fake GitHub: the release is the route on every generated distribution but NixOS, with no password and nothing downloaded to choose it; an install over an old copy on PATH lands in `<userData>/backends/lovely/<tag>`, behind a `current` link, is found ahead of the copy on PATH (`resolveHostCommand`, `source` and `version`, `backendOrigin`) and leaves it alone; an update keeps the build before it and drops older ones; a working download older than the `requires.since` a newer app ships with reads as unusable ("too old") and updates to the fork's latest release; a working copy on PATH runs only once the download is gone; no release, no archive or checksum, a wrong checksum, a build that does not start or lacks a flag, and a latest release older than `requires.since`, each fail and leave the build that was there; Cancel during a held download leaves nothing. The rest runs on generated distributions (an `os-release` file) and sets of `pacman`, `paru`, `yay`, `nix` and `pkexec` stubs: the install route a rule gives, looking that runs no installer, and why there is none. Installs through `pkexec` that are granted, dismissed, refused, lack a polkit agent or conflict, and can be tried again. Phase and progress read from what an AUR helper writes, and announced on a test clock: a new phase at once, other progress at most once a second. Cancel kills the helper's process group, and a second install or cancel is refused. Closing the service's scope, as disposing the runtime does, stops the running install and every process of its step. Cancel is refused, and `cancellable` is false, while the helper runs pacman through `pkexec` and while the app checks the installed backend; when a process outlives the cancel (one that ignores `SIGTERM` stands in for root pacman), the install ends as that process left the backend. A backend whose `--help` hits a loader error or exits 127 is broken and offers a reinstall; one stopped from outside (`SIGTERM`, `SIGKILL`) is not. A reinstall rebuilds, and fails if the backend still does not start or is not on PATH. The check after it runs the backend again, even when only the program behind an unchanged launcher changed. On Nix a reinstall is one `nix profile upgrade`, and a cancelled one leaves the old backend in the profile; a profile `nix-env` made (`manifest.nix`, no `manifest.json`) is installed into with `nix-env -iA`, and `nix profile` never runs. The fake backend answers `--help` and exits at once, and passes the version check. The programs a user already has (JAG-269), with a Nix store of the run's own (`NIX_STORE_DIR`): `unusable` exactly when a generated help (argparse or clap lines, usage lines, lookalikes such as `--fps2`, stdout or stderr) lacks a required flag, named in order; `accepts` for an optional flag; nothing about flags from a broken or stopped help run; one help run per build of the file; `source` and `version` from generated `pacman -Qo`/`-Qm` answers and Nix store names, and how Settings names them (`backendOrigin`); the provider's button and problem for each generated machine (Update for an unusable program, Reinstall for a broken one, How to install without a route); the route for generated machines against a model, where a broken or unusable program is updated through its own package (pacman, the AUR helper, the user's Nix profile, on NixOS too) and a missing one is never installed over another build or a package that provides it; an install over an unusable AUR build rebuilds it, and one that leaves it unusable fails. swaybg (ADR 0010): its route for generated distributions and tools (pacman, apt-get, dnf, Nix, never an AUR helper) with no installer run; apt-get and dnf installs and reinstalls through `pkexec`, their phases from real output, and the error from the last `E:` or `Error:` line; a swaybg on PATH read as the dpkg (`dpkg-query -L`, `-W`) or rpm (`rpm -qf`) package that owns it (with `backendOrigin` and `needsUpdate`), and a broken or unusable one updated through that package, or why not. |
| `../utils/maker-video.test.ts` | Rendering to video, with a fake renderer whose frames are numbered and a fake ffmpeg that keeps them (`test/helpers/video.ts`): every frame once and in order, the loop blend, no file overwritten, nothing left after a cancel or a failure, and which formats an ffmpeg offers. `maker-video.integration.test.ts` renders with the real two (`LWE_RENDER_TESTS=1`) |
| `maker/maker.test.ts` | `MakerService` on the booted app, in a fake Wallpaper Engine install: the readable projects and what the renderer can preview, saves that land in the order asked for and finish when their caller goes away, a document or project it refuses without changing a file, and a delete, announced, and nothing made without Wallpaper Engine. Pictures and frames need Electron and the real renderer, which `node dev/maker/verify.mjs` runs. |
| `rpc/routes/provider.test.ts` | `provider.mutate` and `wallpaper.getWallpapers` on the booted app: Steam's backend installs from the fake GitHub release, with no package manager or password, each step shows in the catalog and is announced, and the refusals for what is installed and nothing to cancel. Every provider in `PROVIDER_IDS` is in this version. Wallhaven, dharmx, bjarneo and local carry swaybg, installed or not as it is on PATH, and Steam `lovely` only. With generated swaybg and awww on PATH or not and a generated `imageRenderer`, the image providers carry the backend of the renderer that draws (the one picked if it works, else one that does) and the catalog's `renderers` says so; a backend action for a renderer the provider does not use is refused. A folder action goes to the provider: Steam, Wallhaven, dharmx and bjarneo refuse it, and an empty path never reaches one. |
| `settings.test.ts` | `settingsToArgs` gives the flags `engineFlags` does, for any settings. |
| `compatibility.test.ts` | `CompatibilityService` marks and scans as a model. Scans use the renderer's real probe, and each wallpaper folder scripts what the backend writes. One test waits out the probe's five seconds for backends that keep running. |
| `system-theme/system-theme.test.ts` | Omarchy `colors.toml`, Hyprland conf with sourced files and variables, the precedence between theme sources, and the portal. The watch: a scheme the platform switches to is announced as `settings.systemTheme`, and after `configurePlatform` only the new platform is watched. On a `TestClock`, a theme file written in place is read again only once the clock passes the debounce, and announced once. |

The unit tests of pure code have generated-input properties next to their examples: the Steam remote's filter combinations and resolutions, the supervisor's placements (a `restart` starts screens together only when they show the same thing with the same pause), the PATH lookup (`host.test.ts`), the button and problem `providerSetup` and `providerProblem` give for any backend state, Update for an unusable one included (`provider-state.test.ts`), the Renderer row's `rendererSetup` and `rendererProblem` for any renderer state (`renderer-setup.test.ts`), `wallpaperSource` for any provider and Workshop id, and the provider labels (`wallpaper-source.test.ts`), Browse's search and selection over generated steps across its sources (`src/renderer/components/workshop/browse-source.utils.test.ts`: a search or a pick shows only on the source it was made on), wallpaper keys, versions, `project.json` properties, `--page`, the RPC transport over a real `MessagePort`, the `SettingsUpdate` and `ScreenTarget` schemas, the local provider's helpers (`local.utils.test.ts`: image extensions in any case, `normalizeFolder` always absolute and stable, `folderToAdd`, and `readFolders` skipping a file the user cannot read), the Wallhaven API client (`remotes/wallhaven/wallhaven.utils.test.ts`: the search URL for any query, always SFW with a known sort and page; a page cut to 24; answers of the wrong shape refused; the rate-limit wait and the backoff), the Wallhaven provider's folder reader (`providers/wallhaven/wallhaven.utils.test.ts`: exactly the finished downloads among part files, lookalikes and folders, named by their details or by id when those are missing, corrupt or of the wrong shape), the index catalogs' helpers (`remotes/index-catalog/index-catalog.utils.test.ts`: download and preview URLs, items, search, filters and sizes, sorting, cursors and page numbers, the controls an index offers, a path listed twice kept once, and the path rule: exactly the paths of plain segments pass, for any path, so a download never leaves its folder or hides), their parsers against the recorded indexes (`dharmx/dharmx.utils.test.ts`, `bjarneo/bjarneo.utils.test.ts`), and the index catalog provider's folder reader (`providers/index-catalog/index-catalog.utils.test.ts`: for a generated tree, exactly the images outside hidden files and folders, and every folder it read, which the provider watches; named by their details or by file name; 12 parts deep and no deeper).

`utils/tray-startup.test.ts` runs the tray's startup on a `TestClock`, with `gdbus` a stub answering whether the bar's StatusNotifierWatcher is there: the tray is made at once when it is, the watcher is looked for again after 1, 2, 4, 8, 16 and 30 s (and not a millisecond earlier) before the tray is made anyway, and it stops looking, making none, once the app quits.

Examples alone cover the backend install's pure steps in `backends/backend.utils.test.ts`: reading `os-release`, the route for each machine, the argv of each install step, the phase and progress in a package manager's output, the message for each failure, and which `--help` runs mean a backend is broken. For the version check (JAG-269): flag matching in the real help texts, the missing flags and the message, `accepts`, a help run that says nothing (timed out, broken, or ended by a signal), pacman owners and Nix store names, the package names that count as another build, the user's Nix profile, and the route for a program already there or another build installed. The same file covers swaybg's routes on Arch, Debian, Ubuntu, Fedora and NixOS, the apt-get and dnf steps, phases and `E:` failures, rpm owners, and updating a dpkg or rpm package. For the release download (ADR 0017): the release route on any x86_64 distribution whatever is installed, none on NixOS or another architecture, the build and checksum picked from GitHub's answer (and the answers, tags, asset lists and releases older than `requires.since` refused), a download older than `requires.since` read as unusable and any other program left to its help, a build of upstream read as unusable for lacking `--headless` and `--frame-stream`, `sha256sum` lines, which files count as a downloaded build, and, as a property, that `withReleaseFolders` puts the download first on PATH once, keeps the rest in order and changes nothing a second time. `renderers/image/image.utils.test.ts` covers swaybg's argv and mode, and that the pattern clearing a leftover swaybg matches its screen and image only, for generated names. `providers/provider.utils.test.ts` covers the provider snapshots `wallpaper.getWallpapers` returns, with swaybg for the image providers, or awww while it draws, and every renderer's backend once. `renderers/awww/awww.utils.test.ts` covers awww's namespace (the SHA-256 of the cache folder: stable on one machine, different between two, never the fixed `wallpaperx`), its cache folder, the environment it gets for any variables, its `img`, `clear` and daemon arguments, and that the pattern clearing a leftover daemon matches the app's own namespace only.

## The e2e suite: `e2e/`

Eleven tests of the paths a user can't do without, against the packaged app, through [e2e](https://e2e.com) and `@e2e-dev/electron`. Every step uses a locator or `expect`: no test asks a model (`agent.act`, `agent.assert`), so a run is deterministic and needs no API key. Telemetry is off everywhere (`E2E_TELEMETRY_DISABLED=1` in the script, the workflows and `distro-smoke.sh`).

### Running it

```bash
bun run package     # builds release/linux-unpacked/linux-wallpaper-engine
xvfb-run -a bun run test:e2e    # the whole suite, about 20 s
xvfb-run -a bun run test:e2e e2e/playlists.e2e.ts
```

It needs an X display. Run it under `xvfb-run -a`, as CI does: without it, every test opens the app's window on your screen and takes focus. The app is started with `--ozone-platform=x11` either way. Nothing touches your config, screens or wallpapers: each test gets its own machine and user-data folder.

`LWE_E2E_EXECUTABLE` points the suite at another build, such as an installed package. `LWE_E2E_OUTPUT` moves the results folder from `.e2e/`: `junit.xml`, and a `trace.md` for each failed test, with every step and the window's accessibility tree.

### The tests

| File | Covers |
| --- | --- |
| `library.e2e.ts` | The sample wallpapers are listed, the search narrows them, and a card opens the details panel with its tags and the custom properties of its `project.json`. |
| `apply.e2e.ts` | A property override is saved to `wallpaper_overrides`. Apply to screen A spawns one backend whose argv is exactly `--screen-root`, `--bg`, the default settings' flags, `--assets-dir` and `--set-property`. The status bar shows the title, and `screen_state` and `last_applied_at` record it. The button on a wallpaper's tile applies it to every screen without opening its details, and then stops it. |
| `stop.e2e.ts` | With backends on A and B, and decoys on a lookalike screen, in a window and in another program naming A, Stop in the status bar kills only A's backend. |
| `pause-mute.e2e.ts` | Pause sends SIGSTOP and saves `paused`, Resume sends SIGCONT. Mute restarts the backend with `--silent` and saves `silent`; Unmute takes it out again. |
| `restart.e2e.ts` | B's backend is killed: the app forgets B at once. A backend left on A from outside the app is cleared by `app.restart()`, which starts A once with the same argv and doesn't bring B back. |
| `playlists.e2e.ts` | Create a playlist in the editor (`playlists`, `playlist_items`), keep it across a relaunch, apply it (the first wallpaper's `--bg`, and Steam's `config.json` never written), step to the next, pause and resume it, stop it, delete it. |
| `settings.e2e.ts` | Launch on startup, Maximum FPS and Scaling are saved, survive a relaunch, and reach the next backend (`--fps 30 --scaling fit`). The autostart entry's `Exec=` starts this binary, and turning the setting off removes it. Turning Mouse interaction off saves `disableMouse`, and `Tiles` in the sort menu saves the tile size and leaves the menu open. |
| `missing-backend.e2e.ts` | With no `lovely` on PATH, Apply on a tile and in the details panel opens the install dialog, which offers `Install` or `How to install`. Dismissing it leaves no backend, no saved screen and a working app. |
| `providers.e2e.ts` | Settings → Providers (#186) lists the five providers with one button each. Wallhaven's Configure shows `Automatic · swaybg`, swaybg's version and package (a `pacman` stub), awww as too old, and the warning for a running hyprpaper (a `ps` stub); picking awww shows the fallback and Update, and Automatic clears it. With swaybg too old, every image provider offers Update. Browse lists its four sources, each starting with no search, and the proxy refused `wallhaven.cc`. Nothing is installed: Install and Update are only looked at. |

### The fixture: `e2e/fixture.ts`

`test` from `e2e/fixture.ts` runs every test on a `machine`, an `auto` fixture:

- `createChildTestEnv` builds the throwaway machine with `SAMPLE_WALLPAPERS` and two monitors. The runner's own `process.env` is left as it was; only the app gets `env.vars` (and `BROWSER=true`), through `electron.launch({ env })`. `@e2e-dev/electron` starts the app with only a few of the runner's variables and an empty `--user-data-dir`, so `library.db` and `settings.json` are in `machine.userData`.
- `machine.sql()` reads `library.db` with `node:sqlite`, `machine.settings()` reads `settings.json`, `machine.backends()` and `machine.backendsOn(screen)` list the live fake backends with their argv.
- After the test it closes the window, so the app quits as it does for a user and its backends die with it, then `dispose()` kills every process of the run by its marker and deletes the folders.
- `machineTest(options, prepare?)` makes a `test` on another machine, such as `{ noBackend: true }`. `prepare(env)` writes fakes and stubs before launch and can return more variables for the app.
- The app runs behind `blockNetwork()` (`test/helpers/network.ts`); `machine.refused()` lists the hosts it tried to reach.
- `openDetails`, `applyFromDetails`, `applyWallpaper` and `settingRow` are the shared steps. A settings row is a `<div><span>Label</span>control</div>` whose control has no accessible name, so `settingRow` finds it by its label.

### Rules for an e2e test

- Assert what the user sees with roles and names, and what the app did from outside: the backend's argv and state, rows in `library.db`, files.
- Never call `electron.evaluate()`. The packaged app is built with the `EnableNodeCliInspectArguments` fuse off, so it has no main-process inspector. Don't pass `--user-data-dir`, `--inspect*` or `--remote-debugging-*`: the engine owns them.
- Wait with `expect` and `expect.poll`, never a fixed sleep.
- Name bottom bar pages only by `Installed`, `Browse`, `Playlists`, `Displays` and `Settings`.
- Never press `Add folder` (it opens the system's folder picker), `Install`, `Reinstall` or `Update`, which would run a real installer.
- Leave the system tray and minimize-on-close off at the end of a test, so closing the window quits the app.
- A test stays under a few seconds. Add one only for a path whose failure a user would hit at once; edge cases belong in the `*.test.ts` next to the code.

### In CI

`E2E tests` (`e2e.yml`) runs `bun run package`, then `xvfb-run -a bun run test:e2e`, and uploads the `.e2e` folder. `Distro tests` runs the same suite inside each distro's container. `E2E tests` runs on pull requests that change `src/**`, `packages/**`, `assets/**`, `index.html`, `electron-builder.yml`, `package.json`, `bun.lock`, `vite.config.mts`, `scripts/app.mjs`, `e2e/**`, `e2e.config.ts`, `test/helpers/**` or the workflow, apart from `*.test.ts` and `src/renderer/design/**`. A pull request that changes only docs, lint config, unit tests or the design page skips it. `Distro tests` runs only from the Release workflow or by hand. The Release workflow runs both and waits for them before publishing.

`scripts/ci/distro-smoke.sh <distro> <release dir> <output dir>` takes four steps in a clean container:

1. It installs the package and checks that the desktop entry's `Exec=` and `Icon=` resolve.
2. It launches the app as an unprivileged user under Xvfb, without `--no-sandbox`, and `smoke-app.mjs` drives it. It then checks that Chromium's sandbox is on: the main process has no `--no-sandbox`, and the renderer runs in a PID namespace of its own under a seccomp-bpf filter (`sandbox.txt`).
3. It checks that the autostart entry the app wrote starts the installed app, or the `.AppImage` file.
4. It runs the e2e suite against the installed binary, as the `tester` user (the host's UID), under `xvfb-run`, with the host's Node mounted at `/opt/node` and the checkout at `/repo`. The AppImage is extracted with `--appimage-extract` and run without `APPIMAGE`, so its updater stays off. The results are copied to `<output dir>/e2e`, which CI uploads with the distro's artifact.

## The UI checks: `bombadil/`

Bombadil explores the packaged app's window on its own. It picks an action from the page as it is (a click, a double click, typing, a key, a scroll, Back, Forward, Reload or a wait), takes it, and checks every exported property against the new state. A run is bounded by time only; Bombadil 0.8 has no seed or step limit. No step asks a model.

### Running them

```bash
bun run package                                          # builds release/linux-unpacked/linux-wallpaper-engine
xvfb-run -a bun run test:bombadil                        # 90 s on a virtual display
BOMBADIL_TIME_LIMIT=30s xvfb-run -a bun run test:bombadil
```

Run it under `xvfb-run` rather than on your own display: Bombadil clicks for minutes, and the window would take focus.

`bun run test:bombadil` runs `scripts/ci/bombadil.ts` with Bun. It:

1. builds a machine with `createChildTestEnv`: `SAMPLE_WALLPAPERS`, two fake monitors, the fake `lovely` and the hermetic PATH, plus a Steam `config.json` holding the playlist "Evening rotation", which the app imports on first launch;
2. starts a `blockNetwork()` proxy (`test/helpers/network.ts`) and starts the app behind it with `--remote-debugging-port=<free port>`, `--user-data-dir=<machine>/user-data`, `--lang=en-US` and `--ozone-platform=x11`, with only `env.vars`, the proxy's variables, `BROWSER=true`, `DISPLAY` and `XAUTHORITY`. It adds `--no-sandbox` only when `LWE_BOMBADIL_NO_SANDBOX=1`, or when AppArmor blocks unprivileged user namespaces;
3. reads the `index.html` page target from `/json/list` and runs `bombadil browser test-external` against it, without `--create-target`, with `--exit-on-violation` and `--chrome-grant-permissions ''` (Bombadil's default grants `local-network`, which Electron 39 rejects), and when Bombadil ends, prints the hosts the proxy refused;
4. on every exit, a failure or Ctrl-C included, kills the app and Bombadil by process group, then every process carrying the run's marker, and deletes the machine.

| Variable | Default | |
| --- | --- | --- |
| `BOMBADIL_TIME_LIMIT` | `90s` | How long to explore: `s`, `m`, `h` or `d`. |
| `BOMBADIL_OUTPUT` | `bombadil-output` | `trace.bin` (every state, with screenshots), `bombadil.log` (every action) and `app.log` (the app's stdout and stderr). Ignored by git. |
| `LWE_BOMBADIL_EXECUTABLE` | `release/linux-unpacked/linux-wallpaper-engine` | Another build, such as an installed package. |
| `LWE_BOMBADIL_PORT` | a free port | The app's remote debugging port. |
| `LWE_BOMBADIL_NO_SANDBOX` | unset | `1` starts the app with `--no-sandbox`. |

The exit code is Bombadil's: `0` when the time ran out with no violation, `2` when a property was violated, `1` when Bombadil or the app failed.

### The spec: `bombadil/ui.bombadil.ts`

Bombadil bundles the spec itself, so it imports only from `@antithesishq/bombadil`, never Node, Bun or the app. One `extract` cell reads the window after every step.

| Export | Holds when |
| --- | --- |
| `noUncaughtExceptions`, `noUnhandledPromiseRejections`, `noConsoleErrors` | Bombadil's defaults. The window logs no error at all on the throwaway machine, so no filter is needed. |
| `shellRendersAfterEveryAction` | `always(eventually(shellOk).within(10, 'seconds'))`: five `nav[aria-label="Pages"]` buttons, among them `Installed`, `Browse`, `Playlists`, `Displays` and `Settings` (`STABLE_PAGES`), and a `<main>`. |
| `routeIsKnown` | The hash route is `/`, `/workshop`, `/playlists`, `/playlists/`, `/playlists/editor`, `/displays` or `/settings`. |
| `barHighlightsCurrentPage` | At most one bottom bar button is active, and on `/`, `/playlists`, `/displays` and `/settings` it is that page's. |
| `atMostOneHeading` | `<main>` holds at most one `<h1>`. |
| `noRouterErrorScreen` | No TanStack Router error screen ("Something went wrong!") or not-found screen ("Not Found"), and `#root` is never emptied by a render crash. |
| `browseListsItsSources` | Browse's source menu, when open, lists Steam Wallpaper Engine, Wallhaven, dharmx and bjarneo, in that order, and only them. |
| `newSourceStartsWithNoSearch` | Right after Browse shows another source (by its menu, the bottom bar or Back), the search box is empty. |
| `providersHaveOneButtonEach` | Settings lists all five providers once it has loaded them, each row with one button. |
| `explore` | Bombadil's `defaultActions`, without clicks on buttons that leave the machine: the updater (`Update now`, `Restart to update`, `Try again`, `View release`), installers (`Install`, `Reinstall`, `Uninstall`, `Update`, `How to install`), Steam (`Download`, `Unsubscribe`, `Open in Steam`) and `Copy`, which writes the X clipboard. |

### A failure

Bombadil prints the property and the extracted state that broke it, for example:

```
routeIsKnown was violated:

as of 00:00.000, it should always be the case that () => …, however at 00:01.448:

ui =
  route: /design
  …
```

The runner then prints the last five states of the trace and how to replay it. To look at it step by step, with a screenshot of each state:

```bash
bunx bombadil browser inspect bombadil-output/trace.bin            # opens Bombadil Inspect
bunx bombadil trace bombadil-output/trace.bin --state 40..50       # the states around the failure
bunx bombadil trace bombadil-output/trace.bin --json --screenshots shots/
```

In CI, download the `bombadil-attempt-<n>` artifact and run the same commands on its `trace.bin`.

### Rules for a property

- Assert what holds on every page and after every action, and only through roles, `data-*` attributes and the bottom bar names in `STABLE_PAGES`.
- Bound every `eventually` with `.within(…)`, so a run can end on a violation.
- A new button that reaches outside the machine (a download, an installer, an external link, the clipboard) goes into `LEAVES_THE_MACHINE` in the same PR.
- Filter console noise only after a run shows it, and only by its exact text.

### In CI

`UI checks` (`bombadil.yml`) runs `bun run package`, allows the unprivileged user namespaces Chromium's sandbox needs, then `xvfb-run -a bun run test:bombadil` for 90 s, and uploads the `bombadil-output` folder. It runs on pull requests that change `src/renderer/**`, `src/shared/**`, `src/preload/**`, `packages/**`, `index.html`, `bombadil/**`, `scripts/ci/bombadil.*`, `test/helpers/**` or the workflow, apart from `*.test.ts` and `src/renderer/design/**`. A pull request that changes only main-process code, docs, lint config, unit tests or the design page skips it. The Release workflow runs it too and waits for it before publishing.

## Writing a test

- Put it next to the code, in `<module>.test.ts`, and import from `vite-plus/test`.
- Test pure functions directly, with examples, properties or both.
- Test a service through `bootApp`, with the real services it uses. Do not export helpers from a service file, or add members to a service, just for a test: a service's public file exports only its service (`local/service-file-shape`). A test in the service's folder can import that folder's `.utils.ts`, `.types.ts` or `.sql.ts` directly; one outside it goes through `<dir>/<dir>.ts`, or a nested service's own public file, such as `remotes/wallhaven/wallhaven.ts` to build a remote on a test clock (`local/no-server-deep-imports`).
- Do not use `vi.mock`, `vi.fn` or `vi.spyOn`. When something outside the app is needed, use the throwaway machine: a fake program in `bin`, a file in the Steam library, or a row in SQLite.
- Assert on what can be seen from outside: argv (`env.liveBackends()`), recorded calls (`env.calls('hyprctl')`), SQLite rows (`app.sql`), files, and return values.
- Prefer one property with an oracle (a small model of the rule) over many examples of the same rule. Use `fc.commands` and `fc.asyncModelRun` for stateful services.
- Move time for what a service schedules on Effect's `Clock` (a `Schedule`, `Effect.sleep`, `Stream.debounce`) with a `TestClock`: `bootApp(env, { layer: TestClock.layer() })`, then `app.run(TestClock.adjust(ms))`. A test of a util that takes no services provides `TestClock.layer()` to the effect it runs (`utils/tray-startup.test.ts`).
- Wait for a process with `waitFor(env.liveBackends, …)`, never with a fixed sleep. That includes waiting for backends to exit: a renderer's `shutdown()` (from its layer's finalizer, when `app.quit()` disposes the runtime) and `pkill -9` return once the signal is sent, so assert that nothing is left with `waitFor`, not with `expect(env.liveBackends()).toEqual([])` at once.
- If a run can leave processes behind, clean them up at the start of the next run, with `process.kill` on the pids from `env.liveBackends()`.

## Recipe for the PRs above this one

When rebasing onto this PR:

1. **Keep** unit tests that use no mocks. **Replace** a test that mocks a service (`vi.mock`, `vi.fn`, `vi.spyOn`) with one on the real service through `bootApp`, in the same file next to the code.
2. **Do not test the internals of `WallpaperService` or `WorkshopService`.** Test through `SupervisorService`, `WallpaperEngineRenderer`, `DatabaseService`, `PlaylistService`, `SteamProvider`, `SystemThemeService`, `CompatibilityService`, or the pure utils and contracts.
3. **Package owner lookups** (`pacman -Qo`, `dpkg -S`, `rpm -qf`): answer the guarded stub, and never run the real command.

   ```ts
   env.stub('pacman', [
     { args: '-Qo /usr/bin/lovely', stdout: 'lovely-git 1.0-1\n' },
   ])
   env.stub('dpkg', [{ args: '-S /usr/bin/lovely', exitCode: 1 }])
   // then: expect(env.calls('pacman')).toEqual([['-Qo', '/usr/bin/lovely']])
   ```

   An unanswered call fails with exit code 127, so a missing stub shows up as a failure and never as a real lookup. `pkexec` and `sudo` are guarded the same way.
4. **Backends**: use `env.spawn(commandLine)` for leftovers and decoys, and `env.screen()` for every screen name. Do not add a cleanup that matches by name.
5. **Fixtures** go next to the code that uses them, in a `fixtures/` folder.
6. **The e2e suite** goes through the window only, so a PR that removes `WallpaperService` or `WorkshopService` (#187, #190) should pass it unchanged. Run `bun run package && xvfb-run -a bun run test:e2e` before pushing; `bun run test` doesn't run it.
   - **A UI handle changed** (a button's name, a heading, a menu item): update its locator in `e2e/`, and the shared steps in `e2e/fixture.ts`.
   - **A new core path** (a new way to apply, stop or restore): add one test to the file of that area, or a new `e2e/<area>.e2e.ts`, through `test` from `e2e/fixture.ts`. Don't add an e2e test for an edge case a property already covers.
   - **A new request off the machine**: nothing to change; the proxy refuses it. Check `machine.refused()` or the runner's log of refused hosts if a test depends on it failing.
   - **A new host program the app runs**: give it a fake in `test/helpers/fake-commands.ts`, or add it to `GUARDED_COMMANDS`, so no test reaches the real one.
   - **A conflict in `e2e/fixture.ts`**: `SAMPLE_WALLPAPERS` lives in `test/helpers/steam-library.ts` (the fixture re-exports it), and the fixture's `createMachineEnv` is `createChildTestEnv` in `test/helpers/test-env.ts`. Keep both there.
7. **The UI checks** run on the same window. A pull request that changes the renderer runs them in CI. To run them before pushing: `bun run package && BOMBADIL_TIME_LIMIT=60s xvfb-run -a bun run test:bombadil`.
   - **The Workshop page became Browse (#186)**: `Browse` is in `STABLE_PAGES`, and its route stays `/workshop`.
   - **A new button that leaves the machine** (#186 and #193 added `Install`, `Reinstall`, `Update`, `How to install` and `Copy`, all blocked): add its name to `LEAVES_THE_MACHINE` in `bombadil/ui.bombadil.ts`.
   - **A new page**: add its hash route to `ROUTES`. If it gets a bottom bar button, change `BAR_PAGES` and, for a stable name, `PAGE_OF_ROUTE`.
   - **A new console error or rejection**: fix it in the app. Filter it in the spec only if it comes from outside the app on the throwaway machine, by its exact text, and say why in the PR.
   - **A violation**: replay `trace.bin` (see [A failure](#a-failure)). A real bug is fixed in the PR that made it. Loosen a property only when the rule it states is no longer the app's.

### Mocked tests replaced by this PR

| Deleted | Now covered by |
| --- | --- |
| `supervisor/supervisor.utils.test.ts`, `renderers/renderer.utils.test.ts` | `supervisor/supervisor.test.ts`, `wallpaper-engine/wallpaper-engine.test.ts` |
| `database/database.test.ts` | `database/database.migrations.test.ts` |
| `playlists/{playlist-runner,steam.utils}.test.ts`, `playlists/playlist-steam.integration.test.ts` | `playlists/playlist.test.ts`, `providers/steam/steam.test.ts` |
| `system-theme/system-theme.utils.test.ts` | `system-theme/system-theme.test.ts` |
| `rpc/electron.test.ts`, `rpc/routes/{display,playlist,settings,wallpaper}.test.ts` | The services behind them, in the tests above. |
| `renderers/awww/awww.test.ts` (#201, with `vi.mock` of the settings, provider and backend services) | `renderers/awww/awww.test.ts` on the real services, and `renderers/awww/awww.utils.test.ts` |
| `wallpaper/wallpaper{,.utils}.test.ts`, `updater.test.ts` | Not replaced. `WallpaperService` is being removed (#187); the updater is covered by the AppImage self-update check in `Distro tests`. |

#203 brings `renderers/renderer.utils.test.ts` back without mocks, for its own refusal and wallpaper-tool helpers (see the table above).

These files were rewritten in place on real services: `supervisor.test.ts`, `database.migrations.test.ts`, `playlist.test.ts`, `steam.test.ts`, `wallpaper-engine.test.ts`, `compatibility.test.ts` and `system-theme.test.ts`.
