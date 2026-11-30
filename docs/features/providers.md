# Providers

Settings has a Providers section listing every provider the app knows: Steam Wallpaper Engine, Wallhaven, Git repositories and Local folders. Installed providers come first.

Each provider is one row like any other setting. The left side shows the icon, name and wallpaper count, with anything broken underneath in red. The right side has one button, chosen by `providerSetup` (ADR 0009):

- **Configure** when the provider's backends are set up. It opens a dialog with the backends, the wallpaper count, and why the provider is unavailable.
- **Install** or **Reinstall** when a backend is missing or broken. The button shows a shield, and a tooltip says you'll be asked for your password, when the install goes through polkit.
- **Progress and Cancel** while an install runs.
- **How to install** when the app cannot install here; the reason sits next to the problem.
- **Coming soon** for providers not in this version.

The Browse page picks one provider at a time from a dropdown under its title. The details panel has one Source row: the provider name opens the Workshop item in Steam, and a preset gets a Preset badge.

## Sub-features

- `providers.settings`: Settings → Providers lists every provider, installed ones first.
- `providers.install`: with `linux-wallpaperengine` missing, Steam's row says it is not installed and has Install. Installing shows the phase, a bar when the package manager reports progress, and Cancel. Once installed, the button becomes Configure.
- `providers.install-failed`: a failed install's error shows under the name, and Install stays.
- `providers.reinstall`: with a backend that does not start, the row says why and has Reinstall.
- `providers.manual`: where the app has no install route, the button is How to install, with the reason.
- `providers.unavailable`: with the backend but no Steam library, Steam's row and Configure say why.
- `providers.coming`: providers not built yet are greyed out, with a Coming soon badge.
- `providers.browse-dropdown`: the dropdown under the Browse title picks the provider; providers with no remote yet are listed but disabled.
- `providers.source-row`: the details panel's Source row opens the Workshop item in Steam, or marks a preset.

## How to get to it (user POV)

- Sidebar → Settings → Providers (the first section).
- The library's empty state → Providers.
- Sidebar → Browse → the provider dropdown.

## Driving it with lwe

**Never run a real package manager, `pkexec` or `sudo`.** Put fakes for every install tool first on `PATH`:

- `pacman` exiting 1 (no repository has the package)
- `pkexec` exiting 126
- `nix` exiting 1
- `paru` and `yay` that write their argv to a file, print `:: Resolving dependencies...`, `Cloning into ...` and `[ N%] Building CXX object` lines with a sleep between them, write a working `linux-wallpaperengine` (`echo Usage; exit 0`) into the fake bin, then print `(1/1) installing linux-wallpaperengine-git`

Give the fake helper a marker file that makes it exit 1 after resolving, to test a failure. On Omarchy or Arch the route is `paru` (or `yay`), elevated.

You also need a temporary `HOME` holding a fake Steam library. Under `$HOME/.local/share/Steam/steamapps/`:

- one wallpaper in `workshop/content/431960/<id>/`
- one preset in `common/wallpaper_engine/assets/presets/<name>/`

Each needs a `project.json` with a `title`, and a `preview.jpg`. Launch with `HOME=... PATH=<fake bin>:$PATH $LWE launch web`.

Scope every click with `--within "#providers"`, because the sidebar has an `Installed` button.

- **Missing.** `$LWE drive snapshot --css "#providers"` shows `Steam Wallpaper Engine 3 linux-wallpaperengine is not installed` and `button "Install"`. Hovering it shows the tooltip `You'll be asked for your password`.
- **Install.** Click `Install`. The snapshot shows `status "Downloading"`, then `status "Building 20%"` and onward, with `button "Cancel"`. `$LWE drive wait --role button --name Configure --within "#providers"` waits for the end. The helper's argv is `-S --noconfirm --sudo pkexec --skipreview --removemake linux-wallpaperengine-git`.
- **Configure.** Click `Configure`. `$LWE drive snapshot --css "[role=dialog]"` shows `dialog "Steam Wallpaper Engine"` with `code: linux-wallpaperengine`, `img "Installed"` and `Wallpapers N`.
- **Cancel.** Delete the fake backend, wait 5 s, then `reload`. Click `Install`, then `Cancel` while building: the row is back to `Install`, and `pgrep -af <fake bin>/paru` finds nothing.
- **Failed.** Create the failure marker, then click `Install`. The row shows `paru exited with code 1: ==> ERROR: ...` under the name.
- **Broken.** Write a fake backend that prints `error while loading shared libraries: ...` to stderr and exits 127. Wait 5 s, then `reload`. The row says `linux-wallpaperengine does not start: ...` and has `button "Reinstall"`, whose argv adds `--rebuild`.
- **Unavailable.** With an empty `HOME`, Steam's row and Configure's alert say `No Steam library with Wallpaper Engine wallpapers was found`. The library's empty state has a `Providers` button that opens `#/settings`.
- **Dropdown.** On Browse, `$LWE drive click --role button --name "Provider: Steam Wallpaper Engine"`. The menu lists Steam Wallpaper Engine (checked), and Wallhaven and Git repositories as disabled `Coming soon` items.
- **Source.** On Installed, click a Workshop card's heading. The details panel shows `button "Steam Wallpaper Engine, open Workshop item <id>"`, which opens `https://steamcommunity.com/sharedfiles/filedetails/?id=<id>` in a new tab. A preset shows `Source Steam Wallpaper Engine Preset` and no remove button.

## Gotchas

- Install tools and backends are looked up in the main process, with a short cache. After changing a fake, wait a few seconds and `reload`.
- The real `pkexec` on the host still counts as present for route detection; only the fakes run, because they come first on `PATH`. So How to install (no route) cannot be reached on an Arch host this way. It is covered by `providerSetup`'s unit tests.
- Steam reads `ready` until its first scan, so its row may flip to Unavailable a moment after launch. That is the status change being announced, not flicker.
- The sidebar's `Browse` and the Browse page's Discover/Browse toggle share a name. Scope with `--within "[data-slot=sidebar]"` or `--within main`.
- The Source link and How to install open a tab in the headless browser. Close it (`/json/close/<id>`) before the next screenshot, or `drive` may attach to it.
