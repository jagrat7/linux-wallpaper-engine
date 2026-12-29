# Providers

Settings has a Providers section listing every provider the app knows: Steam Wallpaper Engine, Wallhaven, dharmx, bjarneo, Local folders and Desktop themes. Installed providers come first.

Each provider is one row like any other setting. The left side shows the icon and name, with anything broken under the name in red, cut off after two lines (hover for the full text). The right side has the wallpaper count, when there are any, and one button, chosen by `providerSetup` (ADR 0009):

- **Configure** (an arrow, named `Configure <provider>`; a click anywhere on the row presses it) when the provider's backends are set up. It opens a dialog with the backends (each with its version and source, such as `1.2.1 · pacman` or `not from a package`), the wallpaper count, and why the provider is unavailable; Local folders adds its folder list. `#/settings?configure=<provider>` opens it directly.
- **Install** (download icon), **Reinstall** (rotate icon) or **Update** (up-arrow icon) when a backend is missing, broken, or a version the app cannot drive (`BackendState.unusable`, ADR 0014). A tooltip says you'll be asked for your password when the install goes through polkit.
- **Cancel** while an install runs, with its progress under the name.
- **How to install** when the app cannot install here; the reason sits next to the problem.
- **Coming soon** for a provider not in this version (none today).

The Browse page picks one provider at a time from a dropdown under its title. Changing it clears the search and closes the details panel. The details panel has one Source row: the provider name opens the Workshop item in Steam, and a preset gets a Preset badge.

The Configure dialog of Wallhaven, dharmx, bjarneo and Local folders has a **Renderer** row in place of their image backend, since the four share it: a dropdown with Automatic, swaybg or awww. Each option in its menu shows its version and source, or why it cannot draw. Its lines and button follow the chosen renderer, with the same states as a provider row, plus any other wallpaper tool running; see `wallpaper-apply.md` ("The image renderer, with a fake awww"). The image provider rows' Install follows the renderer in use. A failed Apply with that backend missing names it and offers Install.

## Sub-features

- `providers.settings`: Settings → Providers lists every provider, installed ones first.
- `providers.install`: with `lovely` missing, Steam's row says it is not installed and has Install. Installing shows the phase, a bar when the package manager reports progress, and Cancel. Once installed, the button becomes Configure.
- `providers.install-failed`: a failed install's error shows under the name, and Install stays.
- `providers.reinstall`: with a backend that does not start, the row says why and has Reinstall.
- `providers.manual`: where the app has no install route, the button is How to install, with the reason.
- `providers.unavailable`: with the backend but no Steam library, Steam's row and Configure say why.
- `providers.image-backend`: Wallhaven, dharmx, bjarneo and Local folders need the image renderer (swaybg by default). One install from any of the four rows moves all four, since they share it.
- `providers.local-folders`: Local folders' Configure lists the folders, adds one through the system folder picker, and removes one, leaving its files alone. See `local-folders.md`.
- `providers.desktop-themes`: Desktop themes counts the wallpapers of every theme it found. Without a theme source it says where to write one, and a broken one says what is wrong. Installed lists only the current theme's. See `playlists.md` ("Following the desktop's theme").
- `providers.coming`: a provider not built yet is greyed out, with a Coming soon badge. Every provider is built today.
- `providers.browse-dropdown`: the dropdown under the Browse title picks the provider; providers with no remote yet are listed but disabled.
- `providers.source-row`: the details panel's Source row opens the Workshop item in Steam, or marks a preset.

## How to get to it (user POV)

- Bottom bar → Settings → Providers (the first section).
- The library's empty state → Providers.
- Bottom bar → Browse → the provider dropdown.

## Driving it with lwe

**Never run a real package manager, `pkexec` or `sudo`.** Put fakes for every install tool first on `PATH`:

- `pacman` exiting 1 (no repository has the package)
- `pkexec` exiting 126
- `nix` exiting 1
- `paru` and `yay` that write their argv to a file, print `:: Resolving dependencies...`, `Cloning into ...` and `[ N%] Building CXX object` lines with a sleep between them, write a working `lovely` (`echo Usage; exit 0`) into the fake bin, then print `(1/1) installing lovely-git`

Give the fake helper a marker file that makes it exit 1 after resolving, to test a failure. On Omarchy or Arch the route is `paru` (or `yay`), elevated.

Steam's `lovely` takes none of these: its Install downloads the latest release of our fork from GitHub into the app's userData (`backends/lovely/`, ADR 0017), with no password, so its button has no tooltip. Its phases are `Resolving`, `Downloading` with a percentage, `Installing` while it unpacks, and `Verifying`. That reaches github.com; the steps below drive the package-manager route, so run them with a backend that has one, such as awww (Wallhaven → Configure → Renderer), or read the release route in `backend.test.ts`.

You also need a temporary `HOME` holding a fake Steam library. Under `$HOME/.local/share/Steam/steamapps/`:

- one wallpaper in `workshop/content/431960/<id>/`
- one preset in `common/wallpaper_engine/assets/presets/<name>/`

Each needs a `project.json` with a `title`, and a `preview.jpg`. Launch with `HOME=... PATH=<fake bin>:$PATH $LWE launch web`.

Scope every click with `--within "#providers"`, because the bottom bar has an `Installed` button.

- **Missing.** `$LWE drive snapshot --css "#providers"` shows `Steam Wallpaper Engine Lovely is not installed` and `button "Install"`. Hovering it shows the tooltip `You'll be asked for your password`.
- **Install.** Click `Install`. The snapshot shows `status "Downloading"`, then `status "Building 20%"` and onward, with `button "Cancel"`. `$LWE drive wait --role button --name "Configure Steam Wallpaper Engine" --within "#providers"` waits for the end. The helper's argv is `-S --noconfirm --sudo pkexec --skipreview --removemake lovely-git`.
- **Configure.** Click `Configure Steam Wallpaper Engine`. `$LWE drive snapshot --css "[role=dialog]"` shows `dialog "Steam Wallpaper Engine"` with `code: Lovely`, `img "Installed"` and `Wallpapers N`.
- **Cancel.** Delete the fake backend, wait 5 s, then `reload`. Click `Install`, then `Cancel` while building: the row is back to `Install`, and `pgrep -af <fake bin>/paru` finds nothing.
- **Failed.** Create the failure marker, then click `Install`. The row shows `paru exited with code 1: ==> ERROR: ...` under the name.
- **Broken.** Write a fake backend that prints `error while loading shared libraries: ...` to stderr and exits 127. Wait 5 s, then `reload`. The row says `Lovely does not start: ...` and has `button "Reinstall"`, whose argv adds `--rebuild`.
- **swaybg.** With no `swaybg` on `PATH`, Wallhaven, dharmx, bjarneo and Local folders each say `swaybg is not installed` with `Install`. On Arch the route is `pkexec pacman -S`; fake `pacman` to answer `-Si swaybg` with exit 0, print pacman's `resolving dependencies...`, `:: Retrieving packages...` and `(1/1) installing swaybg` lines, and write a working fake `swaybg`. Fake `pkexec` to run only programs from the fake bin. Install from one row: all four show the phase, then `Configure`. The fake `pkexec` gets `pacman -S --noconfirm --color never swaybg`.
- **Local folders.** Open `#/settings?configure=local` and add folders as in `local-folders.md`. The dialog lists each folder, truncated from the left, with `Remove <path>`. Removing one drops the wallpaper count and leaves the files.
- **Unavailable.** With an empty `HOME`, Steam's row and Configure's alert say `No Steam library with Wallpaper Engine wallpapers was found`. The library's empty state has a `Providers` button that opens `#/settings`.
- **Dropdown.** On Browse, `$LWE drive click --role button --name "Provider: Steam Wallpaper Engine"`. The menu lists Steam Wallpaper Engine (checked), Wallhaven, dharmx and bjarneo, all enabled; Local folders has no online catalog, so it is not there. Picking one goes to `#/workshop?remote=<id>`. The Browse details panel's trash button says `Unsubscribe` for Steam and `Delete download` for Wallhaven, dharmx and bjarneo. Changing the source clears the search and closes the details panel.
- **Source.** On Installed, click a Workshop card's heading. The details panel shows `button "Steam Wallpaper Engine, open Workshop item <id>"`, which opens `https://steamcommunity.com/sharedfiles/filedetails/?id=<id>` in a new tab. A preset shows `Source Steam Wallpaper Engine Preset` and no remove button.

## Gotchas

- Never click `Add folder` in a headless run: Electron opens the system folder picker on the real desktop.
- With fakes, Cancel stops a `pkexec pacman` install, because the fake `pkexec` runs as the user. A real one runs pacman as root, and Cancel is refused with a message under the name.
- Install tools and backends are looked up in the main process, with a short cache. After changing a fake, wait a few seconds and `reload`.
- The real `pkexec` on the host still counts as present for route detection; only the fakes run, because they come first on `PATH`. So How to install (no route) cannot be reached on an Arch host this way. It is covered by `providerSetup`'s unit tests.
- Steam reads `ready` until its first scan, so its row may flip to Unavailable a moment after launch. That is the status change being announced, not flicker.
- The bottom bar's `Browse` and the Browse page's Discover/Browse toggle share a name. Scope with `--within "footer"` or `--within main`.
- The Source link and How to install open a tab in the headless browser. Close it (`/json/close/<id>`) before the next screenshot, or `drive` may attach to it.
