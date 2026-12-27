# 13. Users pick the image renderer, swaybg or awww, from what works on their machine

Status: accepted, 2026-11-30; amended 2026-12-01 after awww 0.12.1 refused `img --no-cache`. Builds on ADRs 0002, 0003, 0009 and 0010. Issues: JAG-73, JAG-265.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

ADR 0010 chose swaybg to draw still images and rejected awww (formerly swww). awww has fades and plays animated GIFs, but it is packaged only in Arch and nixpkgs, and its daemon was thought to draw on every screen, over a `linux-wallpaperengine` on another one. ADR 0010 left a second image backend open: "another renderer for `image`, picked by a setting".

The owner wants awww as that second renderer: the app says whether each image renderer can work on this machine, and the user picks one.

### What awww's daemon does on every screen

From awww 0.12.1's source (`daemon/src/main.rs`, `daemon/src/wallpaper.rs`, `common/src/cache.rs`, codeberg.org/LGFae/awww, the v0.12.1 tag and `main`, read 2026-11-30 and 2026-12-01):

- `awww-daemon` binds every `wl_output` and makes a layer-shell surface on each, on the `background` layer (or `bottom` with `--layer bottom`; nothing lower). **It has no option to limit itself to some outputs.**
- A new surface is committed **without a buffer** until the client sends an image or a colour for that output, so it is not mapped and covers nothing.
- The one thing that draws uncommanded is the **cache restore**: when a surface is configured, the daemon looks up the last image for that output and namespace in `$XDG_CACHE_HOME/awww/<version>` and runs `awww img` for it. The `awww` client writes that entry on every `img`. When it restores differs by version:
  - **0.12.1**, the packaged release: on the first configure unless the daemon has `--no-cache`, and again whenever a surface that shows an image is resized or rescaled. Its `img` has no `--no-cache` and refuses one (`error: unexpected argument '--no-cache' found`).
  - **Later builds** (`main` since 2bc35c9, May 2026, still versioned 0.12.1, as AUR's `awww-git`): whenever a surface has no image, **even with the daemon's `--no-cache`**. `img --no-cache` stops the client writing the entry.
  - Both versions share `~/.cache/awww/0.12.1/`, so entries a 0.12.1 client wrote would be restored by a later daemon on every screen with no image.
- `--namespace <n>` gives the daemon its own socket (`$WAYLAND_DISPLAY-awww-daemon.<n>.socket`) and its own cache entries.
- `awww clear` takes an RGBA colour, and the daemon's default `argb8888` buffers keep the alpha, so `awww clear 00000000 -o <screen>` leaves a fully transparent surface.
- Within one layer, which surface is on top is up to the compositor. awww cannot be put under `linux-wallpaperengine`, which also uses `background`; it can only sit beside it.

## Decision

`image` has two renderers, **swaybg** (`renderers/image/`) and **awww** (`renderers/awww/`). `KIND_RENDERERS` in `packages/contracts/src/provider.ts` lists them best first, and the `imageRenderer` setting picks one.

### How awww shares the screens

- The awww renderer starts **one `awww-daemon`** with the first screen it draws, as `awww-daemon --namespace wallpaperx-<hash> --no-cache`, and waits until `awww query` answers. `<hash>` is the first 8 hex digits of the SHA-256 of its cache folder (below), so each copy of the app, each dev instance and each test run has its own namespace, and one never kills another's daemon as a leftover.
- The daemon and every client call run with `XDG_CACHE_HOME=$XDG_CACHE_HOME/linux-wallpaper-engine` (or `~/.cache/linux-wallpaper-engine`), so awww's cache is the app's own, and its `awww/` folder is emptied before each daemon starts. The user's `~/.cache/awww` is never read or written.
- Each start begins with `checkBackend(AWWW_BACKEND)` (ADR 0014). `AWWW_BACKEND.requires` has the backend service read `awww img --help` once per build: an awww whose `img` lacks `--namespace`, `--outputs`, `--resize` or `--transition-type` is `unusable`, and the start fails as `unusable-backend` before any daemon starts. `--no-cache` is passed only when `BackendState.accepts` lists it.
- The daemon and client never get the user's `AWWW_*` variables or `INVERT_Y`, which `awww img` reads for its transition, or `NOTIFY_SOCKET`, which the daemon would answer as the app's systemd service. A user's own awww setup cannot change or break the app's draws.
- It draws each screen on its own: `awww img --namespace wallpaperx-<hash> --outputs <screen> [--no-cache] --resize <crop|fit|stretch> --transition-type fade <file>`, with `--no-cache` only where `img` takes it. The app's `default` and `fill` map to `crop`.
- Every screen is its own session. Stopping one **releases** the screen: after 300 ms it is cleared to transparent, or, if it was the last screen, the daemon is stopped. A new image on the same screen within that time draws over the old one with the fade, and reuses the daemon.
- The daemon is stopped on quit with the other backends. A daemon in the app's namespace that this run did not start is one a crashed run left. It is killed before a new one starts, and when the supervisor clears a screen nothing is live on.
- Pause and resume succeed and do nothing, as for swaybg. Window mode is refused.

So the daemon never draws a screen the supervisor did not give it. It starts with an empty cache, so nothing comes back after a restart. A later awww writes no entry at all, so a released screen, which has no image, has nothing to restore. awww 0.12.1 writes one, but restores only on a screen that shows an image, the one the entry names. And the supervisor stays the one place that knows what each screen shows (ADR 0003). It never reaches a daemon the user runs for their own wallpaper, which is in the default namespace.

### Detection

`rendererService.detect()` (`detectRenderers` in `renderer.utils.ts`) says, for each image renderer, whether it **works** here and why not:

| Case | `RendererOption` |
| -- | -- |
| Installed and starts | `installed: true, works: true` |
| Missing, and the app can install it here (ADR 0009's routes) | `installed: false, route`, `works: false` |
| Missing, and the app cannot install it here (awww on Debian, Ubuntu, Fedora) | `installed: false, unsupported`, `works: false`. Link `docsUrl` |
| Installed but does not start, or `awww-daemon` is not on PATH | `broken`, `works: false`. Reinstall fixes it |
| Installed, but a version the app cannot drive (ADR 0014) | `unusable`, `works: false`, with an install `route` that updates it |
| No layer shell: not a Wayland session, or GNOME or Pantheon | `blocked`, `works: false`. Installing does not help |
| awww while a screen plays Wallpaper Engine | `warning`, still `works: true` |
| Another background program runs: swaybg, hyprpaper, swww-daemon, awww-daemon, mpvpaper or Omarchy's background, not started by the app (`runningWallpaperTools`, ADR 0014) | `warning` on swaybg and awww, after awww's own; still `works: true`. The app's own `wallpaperx` daemon is never listed, even one a crashed run left |

The layer shell is read from `WAYLAND_DISPLAY` and `XDG_CURRENT_DESKTOP`/`XDG_SESSION_DESKTOP`. That is a heuristic: a compositor is not asked for its globals.

awww's warning stays because the safety above comes from reading the source, not from running awww next to `linux-wallpaperengine` on each compositor. Once that is checked on Hyprland, Sway and KDE, the warning can go.

### The choice

- `imageRenderer` is `'swaybg' | 'awww' | null`. Null, the default, means the first one that works, so **swaybg** wherever it works.
- The renderer that draws (`KindRenderers.active`) is the chosen one when it works, else the first that works. If none works, it is the chosen one, or swaybg, so the apply fails as `missing-backend` or `exited-early` and the UI offers Install. When `active` is not the chosen one, `fallback` says why, and the supervisor logs it at each start.
- The setting is checked against detection when it is read, not when it is saved: a choice of awww is kept while awww is missing, so it takes over once awww is installed. `settings.update` accepts only `IMAGE_RENDERER_IDS` or null.
- `pickRenderer(item, id)` takes the renderer that `chooseRenderer(kind)` in `supervisor.utils.ts` names from `rendererService.detect()`, at every start. Clearing a screen nothing is live on goes through every renderer for its kind, since either may have drawn it.
- Changing `imageRenderer` restarts only the screens that show images (`restart` with `kinds: ['image']`). A Wallpaper Engine screen keeps its process.
- `AWWW_BACKEND` names the `awww` package for pacman and Nix only, with `awww-daemon` as its `daemon`.

### What the UI reads and calls

The Providers screen (#186) builds the picker from these:

- **The renderers and whether each works:** `wallpaper.getWallpapers` → `catalog.renderers`, a `KindRenderers[]` with one entry for `kind: 'image'`. Each of its `options` (swaybg first, then awww) is a `RendererOption`: `works`, `blocked`, `warning`, and the backend state (`installed`, `broken`, `route`, `unsupported`, `install`) as for a provider's backend.
- **The current choice:** `KindRenderers.chosen` (also `settings.get().imageRenderer`). Null shows as "Automatic".
- **What draws now:** `KindRenderers.active`, and `fallback` when it is not the chosen one. Each image provider's `backends[0].backend` is the active renderer's backend too.
- **Changing it:** `settings.update({ imageRenderer: 'awww' | 'swaybg' | null })`. It restarts the image screens and announces `wallpaper.getWallpapers`, so the catalog is read again.
- **Install awww:** `provider.mutate({ provider: <any image provider>, action: { kind: 'install', renderer: 'awww' } })`, and `reinstall` or `cancel` the same way. Show it when the option has a `route`; link `backend.docsUrl` when it has `unsupported`; offer nothing when it is `blocked`. Progress is in the option's `install`, announced on `wallpaper.getWallpapers` as for any backend.

As built in #186: the Configure dialog of each image provider (Wallhaven, dharmx, bjarneo, Local folders) has a **Renderer** row: a dropdown with Automatic, swaybg and awww, where Automatic shows the renderer in use (`Automatic · swaybg`) and an option that cannot draw says why in a word. The row's Install, Reinstall or docs button, for the chosen renderer, comes from `rendererSetup` (`packages/provider-setup/src/renderer-setup.ts`), the counterpart of `providerSetup`. One line under the row's name shows `fallback`, else `rendererProblem` (with ADR 0014's `unusable`), and a second the active renderer's `warning`. Each menu option shows `backendOrigin` (version and source) or why it cannot draw. #201's stopgap row in Settings → Display is gone. A failed apply whose renderer's backend is missing returns `missingBackend: true` on its `MutationResult` (`showOutcome`). The dialog then names the backend of the kind that failed, Wallpaper Engine's or the active image renderer's, and offers Install through the same `provider.mutate`.

### Versions

The app supports awww **0.12.0 and later**, the releases named awww. Every flag the app passes is in 0.12.0, 0.12.1 and `main` with the same values. Between them the CLI only gains things (`toggle` and `unpause` in 0.12.1; `about` and `img --no-cache` on `main`). `AWWW_BACKEND.requires` lists the four it needs and `--no-cache` as optional, so a future awww that drops one is `unusable` and refused with a message instead of failing each draw.

**swww is not supported.** swww is awww's name before 0.12.0. The app does not look for `swww` or drive it, so a machine with only swww shows awww as not installed, and the Settings row says swww is not supported. `AWWW_BACKEND.conflicts` is `['swww']`, so the app refuses to install awww while swww is installed (ADR 0014): remove swww first, or install awww yourself. A running `swww-daemon` is named in the warning above.

## Why

- **The safety comes from awww's own options and its own cache folder.** A namespace, a cache folder emptied at each start, `--no-cache` on `img` where awww takes it, and a transparent clear are enough to keep the daemon off screens the app did not give it, so awww needs no special case in the supervisor.
- **A setting read against detection, not a picker that refuses.** A user who picks awww and then installs it should get awww without picking again, and one whose awww breaks should still get images.
- **swaybg stays the default.** It is packaged everywhere the app is, and it has never shared a screen with Wallpaper Engine.
- **No new service members.** The choice is a setting, detection is a field on the catalog, install is a field on the existing backend action, and the image-only restart is a field on the existing `restart` command.

## What we gave up

- **No awww on Debian, Ubuntu or Fedora from the app.** They have no package; the UI links awww's install docs.
- **A short delay when a screen leaves awww.** Its image stays up to 300 ms after the screen is stopped, under or over what starts there next.
- **Stacking is the compositor's.** Within the `background` layer, awww's surface may be above or below `linux-wallpaperengine`'s. A released screen is transparent, so either way only the order of two visible surfaces would matter, and the app never puts two on one screen.
- **Layer-shell detection is a guess** from the session's environment. A compositor without layer shell that is not listed still fails at start, as `exited-early`, as before.

## Rejected

- **Hiding awww while a screen plays Wallpaper Engine.** The source shows the daemon stays empty on those screens; a warning keeps the choice open until that is checked on real desktops.
- **One daemon per screen**, each in its own namespace. It would isolate the screens, but every daemon still puts a surface on every output, so it adds surfaces and memory without adding safety.
- **Passing `img --no-cache` always.** awww 0.12.1, the packaged release, refuses it, so no image could be drawn.
- **Reading `awww --version` to choose the flags.** Builds with and without `img --no-cache` both say 0.12.1.
- **Using the user's `~/.cache/awww`.** It is shared between those builds, so a later awww would restore what a 0.12.1 run left on every screen, including Wallpaper Engine ones.
- **Restarting the daemon whenever the set of screens changes.** It drops the fade and restarts GIFs on the other awww screens.
- **Checking the setting when it is saved.** `settings.update` has no failure channel, and a refused choice could not be made before awww is installed.
- **hyprpaper**, for the reasons in ADR 0010.

## GIFs and WebP

`IMAGE_FILE_EXTENSIONS` lists `.gif` and `.webp` for the local, dharmx and bjarneo providers. A GIF shows its first frame with swaybg and plays with awww. awww reads WebP itself. swaybg reads it only when gdk-pixbuf's WebP loader is installed (`webp-pixbuf-loader` on Arch), which most systems lack, so swaybg dies at once on a WebP image there. The start then says so: install the loader, or pick awww in Settings. The library is the same whichever renderer draws, so it does not shift when the choice changes.
