# 9. The app installs backends through the system package manager

Status: accepted, 2026-11-30. Builds on ADRs 0001 and 0007. Issue: JAG-239. Amended 2026-11-30 by ADR 0010: apt-get on Debian and Ubuntu and dnf on Fedora, through `pkexec`, for a backend that names a package there, as swaybg does. Amended 2026-12-07 by ADR 0017: `linux-wallpaperengine` is downloaded from our fork's GitHub release, the binary download this ADR gave up.

Note, 2026-12-27: the code now calls a backend a host program (`HostProgramService` in `src/main/services/host-programs/`, `HostProgram`, `HostProgramState`, `missing-host-program`, ...). This ADR keeps the names it was written with.

## Context

A provider needs the backends of its kinds, such as `linux-wallpaperengine` for Steam. Settings → Providers shows each provider with one button, Configure. When a backend was missing, all the app could do was link the install docs. JAG-239 asks the app to install it, ask for admin rights when needed, show progress, and offer a reinstall when a backend is broken.

How `linux-wallpaperengine` is packaged (checked 2026-11-30):

- **Arch:** only the AUR, as `linux-wallpaperengine-git`, a source build that takes minutes. Repositories such as chaotic-aur may carry a prebuilt copy.
- **Nix:** nixpkgs has `linux-wallpaperengine` (GPL-3.0, x86_64 and aarch64), served prebuilt from the Nix cache.
- **Debian, Ubuntu, Fedora:** no package. Fedora has only personal COPRs.
- **Binaries:** upstream publishes no releases. The one prebuilt build found is a third-party Arch package for x86-64-v3 CPUs, linked against Arch's libraries.

## Decision

### A backend service, with a read and an action

`backendService` (`src/main/services/backends/`) has the two verbs providers and remotes have:

```ts
interface IBackendService {
  // By command: installed, why it is broken, how the app would install it here or why it cannot, the install running
  query(backends: readonly Backend[]): Promise<Map<string, BackendState>>
  // install | reinstall | cancel. Answers once the install has started
  mutate(action: BackendAction & { backend: Backend }): Promise<MutationResult>
}
```

No existing interface grows. Backends belong to wallpaper kinds, not providers: one backend can serve several providers. So the install state lives with the backend, and each provider's snapshot carries it.

### One action over RPC, progress in the read the Providers section already has

- `provider.mutate({ provider, action: { kind: 'install' | 'reinstall' | 'cancel' } })` acts on the provider's backend that needs it: the missing or broken one, or the one installing for `cancel`. It mirrors `remote.mutate`, and its handler calls `providerService.mutate({ kind, provider })`, the same action that removes a wallpaper with `{ kind: 'remove', id }`.
- Progress rides on `wallpaper.getWallpapers`. Each `ProviderBackend` in its `providers` carries `broken`, `route` or `unsupported`, and `install` (phase, progress from 0 to 1 when known, the last lines written, the error). The service announces `wallpaper.getWallpapers` at once on a new phase or when an install ends, and at most once a second in between.
- `providerSetup(snapshot)` in `packages/provider-setup/src/provider-state.ts` tells the UI what the provider's one button does: `configure`, `install`, `reinstall`, `installing`, or `manual` (link `docsUrl`).

### Routes

| Machine | Route | Elevation |
| --- | --- | --- |
| NixOS | `nix profile install nixpkgs#linux-wallpaperengine`, or `nix-env -f '<nixpkgs>' -iA linux-wallpaperengine` in a profile `nix-env` made | none, the user's profile |
| Arch and derivatives (`ID` or `ID_LIKE` is `arch`) | `pkexec pacman -S` when a configured repository has the package (`pacman -Si`), else `paru` or `yay -S --sudo pkexec` | polkit |
| Anything else with Nix | the Nix profile, as on NixOS | none |
| Debian and Ubuntu (`ID_LIKE` has `debian`), for a backend with an `apt` package | `pkexec env DEBIAN_FRONTEND=noninteractive apt-get install -y` | polkit |
| Fedora, for a backend with a `dnf` package | `pkexec dnf install -y` (`reinstall` on a reinstall) | polkit |
| Debian, Ubuntu, Fedora without Nix, for a backend with no package there, such as `linux-wallpaperengine` | none: the UI links the docs and says why | |

- Every command runs with `spawn` and an argv array, never a shell. Package names come from `Backend.packages` in the contracts.
- Admin rights come only from polkit's `pkexec`. The AUR helper builds as the user and runs pacman through `pkexec` (`--sudo pkexec`). The app never asks for, sees or stores a password. Without `pkexec`, Arch has no route.
- A reinstall rebuilds (`--rebuild`) or, on Nix, swaps the package in one step: `nix profile upgrade`, or `nix-env -iA`, which replaces a package of the same name. Either makes one new profile generation once the new build is there, so a reinstall that fails or is cancelled leaves the old backend.
- The app never changes a Nix profile's format. A default profile with a `manifest.nix` and no `manifest.json` was made by `nix-env`, and `nix profile` would convert it, after which `nix-env` refuses to manage any package in it. The app installs there with `nix-env`, so the backend lands in `~/.nix-profile/bin` as before.
- After a step exits 0, the app looks the command up again and runs `--help`. If the command is still missing or still broken, the install fails with that reason.

### Broken

A backend is broken when its `--help` run never reaches its own code: the loader cannot find a library (`error while loading shared libraries`, `symbol lookup error`, a missing GLIBC version), it crashes on a signal, it exits 127, or the kernel cannot run it. A `-git` AUR build breaks like this after an ffmpeg or Boost update. Any other exit code, or running past 5 s, counts as starting. The verdict is kept per file, size and modification time, so it runs again only when the file changes. The check after an install always runs again: an AUR build puts a launcher on PATH that runs the program in `/opt`, and a rebuild can replace the program and leave the launcher as it was.

### Cancel

Each step runs in its own process group, and cancel sends `SIGTERM` to the group. The AUR build and Nix run as the user and stop. Cancel is refused, and `install.cancellable` is false so the UI shows no Cancel button, when it cannot take effect:

- the step is `pkexec` (the pacman, apt-get and dnf routes);
- a process in the step's group runs as another user, or is `pkexec`, as when an AUR helper has started pacman through it;
- the packages are in and the app is checking the backend (`verifying`).

A signal to a group succeeds when it reaches one process in it, so a root pacman started just before the signal can run on. After a cancel the app waits until no process of the group is left. When one outlived the signal, what the package manager did is the outcome: the app checks the backend as after any install, and the install ends installed or failed, never cancelled.

## Why

- **No new members on existing interfaces.** Install is a kind on `mutate`, and progress is a field on the snapshot the Providers section reads.
- **No second read to keep in sync.** The Providers section already reads `wallpaper.getWallpapers`. An RPC stream would tie the install to the component watching it, and the row would lose it when Settings closes.
- **polkit is the desktop's own prompt.** It works in every desktop environment that ships an agent, and leaves passwords out of the app.

## What we gave up

- **A binary download.** Upstream publishes no portable binary, and the one prebuilt build only runs on Arch with an x86-64-v3 CPU. Nix is the binary route: it downloads prebuilt binaries on any distribution that has Nix. A real binary fallback needs a portable build first, such as an AppImage from this project's release workflow. When one exists it becomes another `InstallMethod`.
- **Debian, Ubuntu and Fedora without Nix.** They get the docs link and the reason. Enabling a personal COPR as root is a trust decision the app should not make.
- **A refetch of the whole library on each progress announcement.** It is at most once a second during an install. React Query's structural sharing keeps the grid from re-rendering.
- **Several polkit prompts on an AUR install** when it also installs build dependencies, because Arch's polkit asks for each `pkexec` call.
- **A Nix profile outside PATH.** When the app's PATH does not include `~/.nix-profile/bin`, the install fails with "still not on PATH" and says to restart the app.

## Rejected

- **`sudo` with a password field, or `SUDO_ASKPASS`.** Either would put the password in the app.
- **`IProvider.mutate({ kind: 'install' })`.** A backend is not a provider's: Steam, and later Wallhaven, git and local, would each forward to the same installer.
- **An RPC stream of progress.** See Why.
- **Running the AUR helper through `pkexec`.** AUR helpers refuse to build as root.
