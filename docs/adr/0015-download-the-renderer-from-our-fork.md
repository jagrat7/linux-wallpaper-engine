# 15. The app downloads linux-wallpaperengine from our fork's releases

Status: accepted, 2026-12-07. Builds on ADRs 0009 and 0014.

## Context

The app drove whatever `linux-wallpaperengine` was on PATH, and installed upstream's `linux-wallpaperengine-git` through an AUR helper or nixpkgs (ADR 0009). The wallpaper maker needs things upstream [Almamu/linux-wallpaperengine](https://github.com/Almamu/linux-wallpaperengine) lacks: off-screen previews (`--headless`, `--frame-stream`), camera shake and the zoom fixes. They are commits on our fork, [jagrat7/wallpaperengine](https://github.com/jagrat7/wallpaperengine).

ADR 0009 gave up a binary download because no portable build existed, and said one would become another `InstallMethod` once it did. The fork's release workflow now publishes one for each `v<VERSION>` tag:

- `linux-wallpaperengine-<version>-linux-x86_64.tar.gz`, with one top folder holding the program, the CEF files and a `lib/` of bundled libraries. It is built on Ubuntu 24.04 and stripped. It needs glibc 2.39 or newer, plus the libraries every desktop that runs Electron has: OpenGL and EGL, X11 and Wayland, PulseAudio, D-Bus, NSS.
- `linux-wallpaperengine-<version>-linux-x86_64.tar.gz.sha256`, in `sha256sum` format.

## Decision

- `Backend.packages.release` names a GitHub repository. `WALLPAPER_ENGINE_BACKEND` has only `release: 'jagrat7/wallpaperengine'`, so its route is always `{ method: 'release', tool: 'github', elevated: false }`, on every x86_64 distribution but NixOS. A copy on PATH, from any package, does not change the route: the download goes ahead of it rather than replacing it, so neither a password nor another build is in the way.
- Install asks GitHub for the latest release (`/repos/<repo>/releases/latest`), downloads the archive, checks it against its `.sha256` as it arrives, and unpacks it with `tar` into `<userData>/backends/linux-wallpaperengine/.unpack-<tag>`. It runs that build's `--help` there. A build that does not start, or lacks a required flag, is refused and leaves the build that was there. Otherwise the build becomes `<tag>/`, and the `current` link moves to it in one rename. The build the link left stays, as a wallpaper may still run from it; older ones go.
- `main.ts` puts `<userData>/backends/linux-wallpaperengine/current` first on PATH (`withReleaseFolders`). Every lookup (`resolveHostCommand`, the backend service) and every spawn of the bare command then finds the downloaded build ahead of any other copy. Nothing else had to learn a new path, and the `--help` checks of ADR 0014 run on it as on any program.
- The backend service tells a downloaded build by its path: `source` is `{ kind: 'release', package: <repo> }` and `version` is its tag without the `v`. Settings shows "1.2.0 · GitHub release".
- Cancel aborts the download (`AbortController`) or stops `tar` through its process group, as for any step.
- On NixOS the release does not run: its loader is not where the build looks for it. The flake's package fetches the same release and patches it (`autoPatchelfHook`), so the app finds it on PATH.

## Why

- **One build everywhere.** Debian, Ubuntu and Fedora had no route at all, and Arch users waited minutes for an AUR build of a renderer the maker could not fully use.
- **No password, no package manager.** The build lives in the app's own folder, like its database. Removing the app's data removes it.
- **The latest release, not a pinned one.** The fork ships fixes without an app release. The `--help` check still refuses a build the app cannot drive.

## What we gave up

- **Updating a build that works.** Reinstall and Update are offered only when the build is broken or lacks a flag the app needs (ADR 0014), so a newer release reaches a user when the app starts needing it, or when they install again after removing the folder. An update check against GitHub on every library read would cost a request each time and hit GitHub's rate limit.
- **Other architectures.** The fork builds for x86_64 only.
- **A second check of the archive.** The checksum comes from the same release as the archive, so it catches a broken download, not a compromised release.
