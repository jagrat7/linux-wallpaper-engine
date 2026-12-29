# 20. Lovely ships inside the app and draws everything

Status: accepted, 2026-12-29. Replaces ADRs 0009, 0010, 0013, 0014 and 0017. Amends ADR 0002 (there is one renderer, so no `IRenderer`) and ADR 0018 (no process per wallpaper when the daemon cannot start).

## Context

The app drove up to three outside programs: Lovely for Wallpaper Engine projects, and swaybg or awww for pictures. Each could be missing, broken, too old, or from a package the app must not touch, on five families of distribution. Most of the renderer code answered those questions, and a new user met an Install button before their first wallpaper.

Lovely 1.5.1 shows pictures, GIFs and videos as well as projects, on Wayland, on X11 and in a window. It draws a still picture on Wayland without the graphics card. Its release runs from any folder, with a few common libraries from the system (HarfBuzz, since 1.5.2, is one).

## Decision

- **Lovely is the only renderer.** It draws every kind. A GIF plays, a picture can open in window mode, and a change between a picture and a project has no gap, as one daemon draws both.
- **It ships in every package.** `engine.json` names the release of our fork and its SHA-256. `scripts/engine.mjs` downloads that release, checks it, and unpacks it in `engine/`, which electron-builder copies to `resources/engine`. `bun run package` and `bun run make` run it first. The Nix package reads the same `engine.json` and puts its patched copy on PATH, since the release's loader is not where it looks on NixOS.
- **It runs by name.** `useEngine` puts `resources/engine` first on PATH at launch, so every spawn gets the app's build, whatever else is installed. `WALLPAPERX_ENGINE` names another folder instead, for work on the engine and for tests. In a checkout with no `engine/`, the one on PATH runs.
- **`RendererService` draws, with no driver below it**: `start`, `clear`, `probe` and the debug log. The backend service, the install routes, `renderers`, `detect`, the `imageRenderer` setting and `provider.mutate`'s install actions are gone. So are Create's checks for flags that every engine we ship has.
- **Create offers only what the engine names in its help.** Newer features (custom particles, paths, 3D scenes, the script API, puppet rigs) are in Lovely since 1.5.2, and an older or cut-down build given through `WALLPAPERX_ENGINE` hides what it lacks. `engineFeatures` reads the names.
- **An engine that does not run is one failure**, `engine-unavailable`, with what the engine wrote last, such as a missing glibc version. The screens stay saved, so a later launch brings them back.
- **An app release is how users get a newer engine.** The release workflow refuses to ship while `engine.json` is behind our fork's latest release.

### Coming from an earlier version

- What each screen showed is saved by wallpaper, never by renderer, so it comes back. A saved `imageRenderer` is ignored.
- `clear` still finds what a crashed earlier version left: Lovely under its former name, the swaybg it started (by its screen and image together) and its awww daemon (by the app's own namespace). A swaybg or awww the user runs is never matched.
- The engine downloaded into `<userData>/backends/` and the app's awww cache are removed at launch. No package is removed: the user may use swaybg or awww themselves.

## What we gave up

- **A small download.** The engine is about 216 MB compressed and 490 MB on disk, most of it Chromium (CEF), for web wallpapers.
- **Pictures on systems older than the engine supports.** It needs glibc 2.39: Ubuntu 24.04, Debian 13, Fedora 40. On Debian 12 and Ubuntu 22.04 the app opens, but shows no wallpaper, where swaybg showed pictures.
- **The warning about other background programs.** It was shown beside the renderer picker only.
- **Engine fixes between app releases.**

## Rejected

- **Downloading the engine on first launch.** Smaller packages, but the install step, its failures and its states stay.
- **Sharing Electron's Chromium.** CEF is another build with another interface.
- **Keeping swaybg for older systems.** It keeps the choice, the detection and the second kind of session for systems that cannot show anything else.
