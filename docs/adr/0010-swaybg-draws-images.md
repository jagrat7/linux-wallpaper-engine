# 10. swaybg draws still images, one process per screen

Status: accepted, 2026-11-30. Builds on ADRs 0002, 0008 and 0009; checks its program as ADR 0014 says. Issues: JAG-73, JAG-227.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

Wallhaven, the index catalogs (dharmx and bjarneo) and local folders give still images, so the app needs a second renderer beside the Wallpaper Engine one. JAG-73 left the backend open: awww (formerly swww), hyprpaper or swaybg. The renderer has to:

- show an image on one screen while `linux-wallpaperengine` keeps the others, and switch a screen between the two without disturbing the rest;
- be installable from the app (ADR 0009) on Arch, Nix, Debian, Ubuntu and Fedora;
- run on the desktops the app supports: Hyprland, Sway and other wlroots compositors, and KDE.

The spike read each project's source and docs and where each is packaged (Repology, 2026-11-30):

| | swaybg | awww (swww) | hyprpaper |
| -- | -- | -- | -- |
| Packaged in | Arch extra, Debian 12+, Ubuntu 24.04+, Fedora 40+, nixpkgs | Arch extra, nixpkgs (as `swww` on stable) | Arch extra, Debian 13 backports+, Ubuntu 25.04+, nixpkgs; Fedora 41 at most |
| Desktops | Any compositor with wlr-layer-shell: Hyprland, Sway, river, niri, KDE. Not GNOME | Same; its README says not GNOME | Hyprland first; its IPC is Hyprland's |
| Process model | One plain process; each `--output` gets a surface, other screens get none | A daemon that draws on every screen, driven by a client over a socket | A daemon with a config file and IPC |
| Per screen | `-o <name>`; one process per screen | `awww img -o <name>` | `wallpaper = <name>,<file>` |
| Transitions | None | Many, and animated GIFs | None |
| Next to `linux-wallpaperengine` | Draws only the screens it is given | The daemon puts a surface on every screen at start, over a `linux-wallpaperengine` started before it | Draws the screens its config names |

All three draw a layer-shell surface on the background layer, as `linux-wallpaperengine` does, so none works on GNOME.

## Decision

The image renderer (`src/main/services/renderers/image/`) runs **swaybg**, one process per screen: `swaybg --output <screen> --image <file> --mode <fill|fit|stretch>`.

- Each screen is its own session. Stopping or changing one screen kills that screen's swaybg only; a `linux-wallpaperengine` on another screen is never touched, and the supervisor already stops a screen before it starts the next backend there.
- Scaling comes from the settings and the wallpaper's override, as for Wallpaper Engine. The app's `default` maps to swaybg's `fill`, since swaybg's own default stretches.
- A still image has nothing to pause. Pause and resume succeed and send no signal.
- Window mode is refused with a message: swaybg has no window.
- A swaybg a crashed run left is found by its screen and its image together, so a swaybg the compositor runs for its own background, as Sway does, is never killed.
- A start first runs `checkBackend(IMAGE_BACKEND)` (ADR 0014). `IMAGE_BACKEND.requires` lists the three flags the renderer passes, `--output`, `--image` and `--mode`, so a swaybg whose help lacks one is refused as `unusable-backend` and the screen keeps what it showed. swaybg's help has listed all three since 1.0 (2019-04-26), its first release apart from sway, so in practice only a broken or unrelated `swaybg` on PATH is refused.
- `IMAGE_BACKEND` in `packages/contracts/src/provider.ts` names the `swaybg` package for pacman, apt, dnf and Nix, and `KIND_BACKENDS.image` points at it, so every image provider shows Install, progress and Reinstall like Steam.
- ADR 0009's routes gain apt-get on Debian and Ubuntu and dnf on Fedora, elevated through `pkexec`, used only for a backend that names a package there. `linux-wallpaperengine` names none, so its routes do not change.
- `KIND_CAPABILITIES` in `packages/contracts/src/wallpaper.ts` says what the UI offers per kind. An image offers its scaling only, so the details panel hides the audio, mouse, parallax and particle overrides, project properties and the compatibility check.

## Why

- **It is packaged everywhere the app is.** swaybg is in the official repositories of every distribution ADR 0009 installs on. awww is only in Arch and Nix, so Debian, Ubuntu and Fedora users would get the docs link.
- **One process per screen is the model the renderers already have.** `BackendProcesses`, the early-exit check, kill by command line and `RenderSession.stop` all work unchanged. A daemon would need a client, a socket and a second kind of session.
- **It never touches a screen it was not given.** awww's daemon draws every screen when it starts, so starting it after `linux-wallpaperengine` would cover the animated wallpapers on the other screens.
- **It has no state of its own.** No config file to write and no cache that brings back an old image after a restart; the supervisor stays the one place that knows what each screen shows (ADR 0003).

## What we gave up

- **Transitions.** Changing an image cuts over: the old swaybg is killed, then the new one starts, so the desktop's own background shows for a moment. awww's fades and wipes would need its daemon.
- **Animated GIFs.** swaybg draws the first frame. dharmx/walls has a few GIFs; they show still.
- **GNOME.** No layer shell, so swaybg exits at once and the apply fails as `exited-early`, as `linux-wallpaperengine` does there.
- **One process per screen** costs a little memory per screen, against one daemon.

## Rejected

- **awww.** Transitions and GIFs, but packaged only for Arch and Nix, and its daemon draws on every screen.
- **hyprpaper.** Driven through Hyprland's IPC and a config file, so it ties the image renderer to one compositor, and it is not in Fedora's current releases.
- **Drawing images with `linux-wallpaperengine`.** It plays Wallpaper Engine projects, not plain images.

## Still open

- ~~A second image backend, such as awww for transitions, would be another renderer for `image`, picked by a setting.~~ Done in ADR 0013: awww is the second renderer, picked by the `imageRenderer` setting against what works on the machine. Its source shows the daemon leaves a screen empty until told to draw it, so the "draws every screen" row above holds only for its cache restore, which ADR 0013 keeps off.
