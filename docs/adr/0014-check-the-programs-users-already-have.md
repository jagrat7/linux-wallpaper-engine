# 14. One check for the renderer programs a user already has

Status: accepted, 2026-12-01. Builds on ADRs 0002 and 0009. ADRs 0010 and 0013, above it in the stack, fill in their renderers' parts. Issues: JAG-73, JAG-269.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

Users often have a renderer's program before they open the app. It may come from pacman, an AUR `-git` build, Nix, or a build copied onto PATH by hand. It may be a version the app cannot drive. Before this, the app looked only at whether the command was on PATH and whether `--help` started (ADR 0009). An old build then failed at each start with its own error, such as `Unknown argument: --playlist`.

awww's PR (#201, ADR 0013 "Versions") solved this for awww alone. It reads `awww img --help` and refuses an awww that lacks `--namespace`, `--outputs`, `--resize` or `--transition-type`. Each later renderer would need the same check.

Other wallpaper tools also draw the desktop background and share the screens with the app. On this machine (Omarchy 4.5, read 2026-12-01), Omarchy no longer runs swaybg. `omarchy-theme-bg-set` hands the image to Omarchy's Quickshell shell (`quickshell -n -p /usr/share/omarchy/shell`). That shell draws it on a `background` layer-shell surface (`omarchy-background`). The upgrade to 4 removes the `swaybg` package. Omarchy 3 started `swaybg -i ~/.config/omarchy/current/background -m fill` itself.

The owner decided that **no member is added to `IRenderer` or to any service interface**. The check works through `Backend`, `BackendState`, `StartFailureReason` and helpers.

## Decision

### What a renderer needs is data on its `Backend`

`Backend.requires` (`packages/contracts/src/provider.ts`) says what the program's help must list:

```ts
interface BackendRequirements {
  helpArgs?: readonly string[] // ['--help'] when not set; awww: ['img', '--help']
  flags: readonly string[]     // long flags it must list, or the version is unusable
  optional?: readonly string[] // flags passed only where listed, reported in `accepts`
  since: string                // the first release with every flag, for the message
}
```

A flag counts when the help lists it as an option, on its own or after its short form (`-v, --volume`). It must start after a line start, space, comma or bracket, and end before a space, comma, `=`, `<`, bracket or line end. So `--screen` is not found inside `--screen-root`. Help on stdout and on stderr both count.

The Wallpaper Engine backend requires all 16 flags that the renderer, the playlist runner and the settings pass. The newest are `--playlist` (upstream on 2025-12-09) and `--disable-particles` (2025-12-10), so `since` is "built on 2025-12-10". Read from upstream's `ApplicationContext.cpp` on 2026-12-01. ADR 0017 added `--headless` and `--frame-stream`, which only our fork lists, and made `since` the fork release the app ships with.

### `backendService.query()` reports it, from the run it already made

`query` already ran `--help` to tell whether a program starts (`brokenReason`). That run now uses `helpArgs` and keeps stdout too. One run per file, size and modification time answers both questions. A program is run again only after it changes.

`BackendState` gains:

| Field | What it says |
| -- | -- |
| `source` | Where the program on PATH came from: `pacman` (a repository package), `aur` (a package no repository has, built here, such as `awww-git`), `nix` (a Nix store package) or `path` (no package owns it). The package name comes with the first three. |
| `version` | From the package: `pacman -Qo` without the release number, or the Nix store name. Missing for `path`. |
| `unusable` | Why the app cannot drive this version: the missing flags, and `since`. It also gets an install `route`, as a broken backend does, and `install` is allowed for it. |
| `accepts` | The `optional` flags the help lists. Present only for a backend that has `optional` flags. |

Programs are found with links followed. A file under `/nix/store/<hash>-<name>-<version>/` is from Nix (the store is `NIX_STORE_DIR` when it is set, as Nix reads it). Otherwise `pacman -Qo <file>` names its package, and `pacman -Qmq <package>` tells an AUR build from a repository package. Both read pacman's local database and need no root. Without pacman, the source is `path`.

The help run does not say anything about flags when it timed out, could not start, was ended by a signal (as when it is stopped from outside), or the program is broken. In those cases `unusable` is not set, and `broken` says why when it is broken. A run ended by a signal is kept like any other, so the flags are checked again only once the file changes or the app restarts.

After an install, a program that is still unusable fails the install with the reason.

### An install never adds a second build

The install `route` for a backend that is broken or unusable updates the package that holds the program on PATH, never a different one (`pickInstallRoute`):

| The program on PATH came from | Route |
| -- | -- |
| A pacman repository package, such as chaotic-aur's `awww-git` | `pacman -S` of that package |
| An AUR package, such as `linux-wallpaperengine-git` | The AUR helper rebuilds that package (`--rebuild`) |
| A Debian, Ubuntu or Fedora package (`dpkg-query -L` of its `apt` package, `rpm -qf`; added with apt and dnf in #196) | apt-get or dnf reinstalls that package |
| A Nix package in the user's own profile (`~/.nix-profile`, `~/.local/state/nix/profile`), on NixOS too, where the app installs it there | Upgraded in one step (`nix profile upgrade`, or `nix-env -iA` in a profile `nix-env` made), when it is the backend's `nix` package |
| A Nix package from a NixOS system or Home Manager configuration (`/run/current-system/sw`, `/etc/profiles/per-user`) | None: `unsupported` says to update it in that configuration |
| A file no package owns | None: a package would land behind it on PATH, so `unsupported` says to update or remove it |

An `install` of a program already on PATH runs as a `reinstall`, so an AUR build is rebuilt rather than skipped.

When the backend is missing, a new install is refused with `unsupported` if pacman shows another build installed:

- one of `backendPackageNames(backend)`: its pacman and AUR packages, their `-git` and `-bin` builds (`packageBuilds`), and `Backend.conflicts`, such as `swww` for awww (read with `pacman -Qq`); or
- a package that provides the one the route would install (`pacman -T`).

The route's own package being installed is not a conflict. A Nix route is refused next to any of them, as it would add a second build. So the app never offers `awww` while `awww-git` or `swww` is installed, nor `linux-wallpaperengine` over `linux-wallpaperengine-git`.

### `start()` refuses a program it cannot drive

`StartFailureReason` gains `'unusable-backend'`. A renderer's `start()` begins with `checkBackend(backend)` (`renderers/renderer.utils.ts`). It reads `backendService.query` and returns:

- `missing-backend` when the program is not on PATH, with `"<label> is not installed or is not available on PATH"`. For Wallpaper Engine that is `BACKEND_NOT_INSTALLED_ERROR_MESSAGE`, so the UI's dialog still matches.
- `unusable-backend` with `BackendState.unusable` as the message.
- Nothing otherwise, so the start goes on. A broken program still runs, so the start reports the program's own error.

The supervisor treats `unusable-backend` like `missing-backend` (`keepsScreens`). The screens keep what they showed, saved and not live, so the wallpaper comes back once the program is updated.

The Wallpaper Engine renderer uses it now. Its playlist starts go through the same check, since it runs before the playlist runner.

### Wallpaper tools that are already running

`runningWallpaperTools()` (`renderers/renderer.utils.ts`) lists the processes with `ps -e -ww -o pid=,ppid=,args=`. The pure helper `findWallpaperTools(processes, self)` keeps those that:

- run as `swaybg`, `hyprpaper`, `swww-daemon`, `awww-daemon` or `mpvpaper`, or are Omarchy's shell (`quickshell`/`qs` with `-p …/omarchy/shell`);
- are not the app's process and do not run under it.

It names Omarchy's own: a swaybg whose image is `…/omarchy/current/background` is "Omarchy's swaybg", and Omarchy's shell is "Omarchy's background". `wallpaperToolsWarning(tools)` turns the list into the text of `RendererOption.warning` (#201), naming each tool once.

The app only reads the process list. It never stops these programs.

### How the other PRs use it

- **swaybg (#196):** set `IMAGE_BACKEND.requires` (`--output`, `--image`, `--mode`) and start with `checkBackend`.
- **Picking the image renderer (#201):** put `wallpaperToolsWarning(await runningWallpaperTools())` in `RendererOption.warning` in `detectRenderers`, since `detectRenderers` comes with #201. A `RendererOption` with `unusable` does not work.
- **awww (#201):** set `AWWW_BACKEND.conflicts: ['swww']`, since awww replaces swww. Move `AWWW_IMG_FLAGS` and `awwwImgTakesNoCache` onto `AWWW_BACKEND.requires` (`helpArgs: ['img', '--help']`, `optional: ['--no-cache']`, `since: '0.12.0'`). Read `accepts?.includes('--no-cache')` instead of running `img --help` at each daemon start. Leave out the app's own namespace daemon when it joins the warning.
- **Backend installs (#193):** nothing more. The routes here already update the installed package and refuse an install over another build. #193 sits below this PR, so it cannot read `source` itself.
- **Providers UI (#186):** show `version` and `source`, `unusable` with the install route, and the renderer option's `warning`.

## Why

- **Data, not methods.** A new renderer only fills in `requires`. No interface grows, and the UI reads fields it already receives.
- **One run.** The help run that tells whether a program starts also shows its flags. A program that has not changed is never run twice.
- **Flags, not version numbers.** awww's later builds still say 0.12.1, and `linux-wallpaperengine` has no version at all (its argparse says `0.0`). Only the help shows what a build takes. The package version is shown, but nothing depends on it.
- **A start refuses with a reason.** "This version of linux-wallpaperengine cannot be used: `linux-wallpaperengine` has no --playlist" tells the user what to do. "Unknown argument" does not. The screens are kept, as for a missing backend, so updating brings them back.

## What we gave up

- **A flag in the help's prose counts.** A help that mentions `--screen-root` only in another option's description passes. No real help found does this.
- **Requiring every flag refuses older builds outright.** A Wallpaper Engine build from before 2025-12-10 cannot be used even with particles left on. Refusing every start is clearer than failing only when a setting is changed.
- **Conflicts are found through pacman only.** Elsewhere only Nix installs, and the app does not look for another build in the Nix profile.
- **The source is pacman, dpkg, rpm or Nix only.** A program from Flatpak or a Home Manager wrapper outside the store shows as `path`, with no version. On Fedora a reinstall takes the same version, so it fixes a broken swaybg but not an old one.
- **The tool list is fixed.** A background program not on it (such as wpaperd or GNOME's own background) gives no warning.
- **A program the app started is listed once it no longer runs under the app**, as after a crash. It is listed until the supervisor clears it.

## Rejected

- **A `check()` or `version()` member on `IRenderer` or the backend service.** The owner ruled out new members, and `query` already returns per-backend state.
- **Running `--version`.** It would be a second run, and the programs here either lack it or report a version that does not match their flags.
- **Stopping a conflicting tool, or Omarchy's background.** They are the user's. The app warns and leaves them running.

## Tests

The tests sit next to the code. `backends/backend.utils.test.ts` has examples of the flag matching, sources and routes. `backends/backend.test.ts` checks the version check, the source and the routes through `BackendService`, on generated help, owners and machines. `renderers/wallpaper-engine/wallpaper-engine.test.ts` checks the refusal through the supervisor, and `renderers/renderer.utils.test.ts` the refusal itself and the wallpaper tools, on generated process tables and on decoys the test starts. `docs/testing.md` lists what each covers.
