# 13. Users pick the image renderer, swaybg or awww, from what works on their machine

Status: accepted, 2026-11-30. Builds on ADRs 0002, 0003, 0009 and 0010. Issues: JAG-73, JAG-265.

## Context

ADR 0010 chose swaybg to draw still images and rejected awww (formerly swww). awww has fades and plays animated GIFs, but it is packaged only in Arch and nixpkgs, and its daemon was thought to draw on every screen, over a `linux-wallpaperengine` on another one. ADR 0010 left a second image backend open: "another renderer for `image`, picked by a setting".

The owner wants awww as that second renderer: the app says whether each image renderer can work on this machine, and the user picks one.

### What awww's daemon does on every screen

From awww 0.12.1's source (`daemon/src/main.rs`, `daemon/src/wallpaper.rs`, `common/src/cache.rs`, codeberg.org/LGFae/awww, read 2026-11-30):

- `awww-daemon` binds every `wl_output` and makes a layer-shell surface on each, on the `background` layer (or `bottom` with `--layer bottom`; nothing lower). **It has no option to limit itself to some outputs.**
- A new surface is committed **without a buffer** until the client sends an image or a colour for that output, so it is not mapped and covers nothing.
- The one thing that draws uncommanded is the **cache restore**: on a surface's first configure, the daemon looks up the last image for that output in `$XDG_CACHE_HOME/awww/<version>` and runs `awww img` for it. It does this even with `--no-cache`, whenever the surface has no image yet. The lookup matches the daemon's **namespace**, and `awww img` writes an entry only without `--no-cache`.
- `--namespace <n>` gives the daemon its own socket (`$WAYLAND_DISPLAY-awww-daemon.<n>.socket`) and its own cache entries.
- `awww clear` takes an RGBA colour, and the daemon's default `argb8888` buffers keep the alpha, so `awww clear 00000000 -o <screen>` leaves a fully transparent surface.
- Within one layer, which surface is on top is up to the compositor. awww cannot be put under `linux-wallpaperengine`, which also uses `background`; it can only sit beside it.

## Decision

`image` has two renderers, **swaybg** (`renderers/image/`) and **awww** (`renderers/awww/`). `KIND_RENDERERS` in `packages/contracts/src/provider.ts` lists them best first, and the `imageRenderer` setting picks one.

### How awww shares the screens

- The awww renderer starts **one `awww-daemon`** with the first screen it draws, as `awww-daemon --namespace wallpaperx --no-cache`, and waits until `awww query` answers.
- It draws each screen on its own: `awww img --namespace wallpaperx --outputs <screen> --no-cache --resize <crop|fit|stretch> --transition-type fade <file>`. The app's `default` and `fill` map to `crop`.
- Every screen is its own session. Stopping one **releases** the screen: after 300 ms it is cleared to transparent, or, if it was the last screen, the daemon is stopped. A new image on the same screen within that time draws over the old one with the fade, and reuses the daemon.
- The daemon is stopped on quit with the other backends. A daemon in the app's namespace that this run did not start is one a crashed run left. It is killed before a new one starts, and when the supervisor clears a screen nothing is live on.
- Pause and resume succeed and do nothing, as for swaybg. Window mode is refused.

So the daemon never draws a screen the supervisor did not give it. It never writes or reads a cache entry of its own, so nothing comes back after a restart, and the supervisor stays the one place that knows what each screen shows (ADR 0003). It never reaches a daemon the user runs for their own wallpaper, which is in the default namespace.

### Detection

`detectRenderers` says, for each image renderer, whether it **works** here and why not:

| Case | `RendererOption` |
| -- | -- |
| Installed and starts | `installed: true, works: true` |
| Missing, and the app can install it here (ADR 0009's routes) | `installed: false, route`, `works: false` |
| Missing, and the app cannot install it here (awww on Debian, Ubuntu, Fedora) | `installed: false, unsupported`, `works: false`. Link `docsUrl` |
| Installed but does not start, or `awww-daemon` is not on PATH | `broken`, `works: false`. Reinstall fixes it |
| No layer shell: not a Wayland session, or GNOME or Pantheon | `blocked`, `works: false`. Installing does not help |
| awww while a screen plays Wallpaper Engine | `warning`, still `works: true` |

The layer shell is read from `WAYLAND_DISPLAY` and `XDG_CURRENT_DESKTOP`/`XDG_SESSION_DESKTOP`. That is a heuristic: a compositor is not asked for its globals.

awww's warning stays because the safety above comes from reading the source, not from running awww next to `linux-wallpaperengine` on each compositor. Once that is checked on Hyprland, Sway and KDE, the warning can go.

### The choice

- `imageRenderer` is `'swaybg' | 'awww' | null`. Null, the default, means the first one that works, so **swaybg** wherever it works.
- The renderer that draws (`KindRenderers.active`) is the chosen one when it works, else the first that works. If none works, it is the chosen one, or swaybg, so the apply fails as `missing-backend` or `exited-early` and the UI offers Install. When `active` is not the chosen one, `fallback` says why, and the supervisor logs it at each start.
- The setting is checked against detection when it is read, not when it is saved: a choice of awww is kept while awww is missing, so it takes over once awww is installed. `settings.update` accepts only `IMAGE_RENDERER_IDS` or null.
- `pickRenderer(item, id)` takes the renderer that `chooseRenderer(kind)` names, at every start. Clearing a screen nothing is live on goes through every renderer for its kind, since either may have drawn it.
- Changing `imageRenderer` restarts only the screens that show images (`restart` with `kinds: ['image']`). A Wallpaper Engine screen keeps its process.
- `AWWW_BACKEND` names the `awww` package for pacman and Nix only, with `awww-daemon` as its `daemon`.

### What the UI reads and calls

The Providers screen (#186) builds the picker from these:

- **The renderers and whether each works:** `wallpaper.getWallpapers` → `catalog.renderers`, a `KindRenderers[]` with one entry for `kind: 'image'`. Each of its `options` (swaybg first, then awww) is a `RendererOption`: `works`, `blocked`, `warning`, and the backend state (`installed`, `broken`, `route`, `unsupported`, `install`) as for a provider's backend.
- **The current choice:** `KindRenderers.chosen` (also `settings.get().imageRenderer`). Null shows as "Automatic".
- **What draws now:** `KindRenderers.active`, and `fallback` when it is not the chosen one. Each image provider's `backends[0].backend` is the active renderer's backend too.
- **Changing it:** `settings.update({ imageRenderer: 'awww' | 'swaybg' | null })`. It restarts the image screens. Read `getWallpapers` again afterwards; the settings change is not announced on its own.
- **Install awww:** `provider.mutate({ provider: <any image provider>, action: { kind: 'install', renderer: 'awww' } })`, and `reinstall` or `cancel` the same way. Show it when the option has a `route`; link `backend.docsUrl` when it has `unsupported`; offer nothing when it is `blocked`. Progress is in the option's `install`, announced on `wallpaper.getWallpapers` as for any backend.

## Why

- **The safety comes from awww's own options.** A namespace, `--no-cache` on `img` and a transparent clear are enough to keep the daemon off screens the app did not give it, so awww needs no special case in the supervisor.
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
- **Restarting the daemon whenever the set of screens changes.** It drops the fade and restarts GIFs on the other awww screens.
- **Checking the setting when it is saved.** `settings.update` has no failure channel, and a refused choice could not be made before awww is installed.
- **hyprpaper**, for the reasons in ADR 0010.

## GIFs

`IMAGE_FILE_EXTENSIONS` already lists `.gif` for the local and git providers, so a GIF shows its first frame with swaybg and plays with awww. Nothing changes per renderer, so the library does not shift when the choice changes. WebP stays out: swaybg's gdk-pixbuf usually cannot read it, and the library is the same whichever renderer draws.
