# Providers

Settings has a Providers section that lists every provider the app knows: Steam Workshop, Wallhaven, Git repositories and Local folders. Each is one row like any other setting: icon, name and a status dot, with its wallpaper count and Browse, Install backend, the reason it is unavailable, or Coming soon on the right. Installed providers come first. The Browse page picks one provider at a time from a dropdown under its title. The details panel has one Source row: the provider, which opens the Workshop item in Steam, or a Preset badge.

## Sub-features

- `providers.settings`: Settings → Providers lists every provider, installed ones first.
- `providers.backend-missing`: with no `linux-wallpaperengine` on PATH, Steam has a warning dot and Install backend.
- `providers.unavailable`: with the backend but no Steam library, Steam has a warning dot and the reason.
- `providers.coming`: providers not built yet are greyed, with a Coming soon badge.
- `providers.browse-dropdown`: the dropdown under the Browse title picks the provider; providers with no remote yet are listed but disabled.
- `providers.source-row`: the details panel's Source row opens the Workshop item in Steam, or marks a preset.

## How to get to it (user POV)

- Sidebar → Settings → Providers (the first section).
- The library's empty state → Providers.
- Sidebar → Browse → the provider dropdown; or Settings → Providers → Browse on an installed provider.

## Driving it with lwe

Preconditions: a temporary `HOME` holding a fake Steam library, and a fake `linux-wallpaperengine` (a script that runs `exec -a "linux-wallpaperengine $*" sleep 100000`) in a folder you can put first on `PATH`. Under `$HOME/.local/share/Steam/steamapps/`, put one wallpaper in `workshop/content/431960/<id>/` and one preset in `common/wallpaper_engine/assets/presets/<name>/`, each with a `project.json` holding a `title` and a `preview.jpg`. Launch three times: `HOME=... PATH=<fake bin>:$PATH $LWE launch web`, then without the fake bin on `PATH`, then with an empty `HOME` and the fake bin.

- **Settings.** `$LWE drive click --role button --name Settings --exact`. `$LWE drive snapshot --css "#providers"` shows `Steam Workshop` first with `img "Installed"`, the wallpaper count and `button "Browse"`, then Wallhaven, Git repositories and Local folders, each `Coming soon`.
- **Browse from Settings.** Click `Browse` inside `#providers`: `$LWE drive url` ends with `#/workshop?remote=steam`.
- **Dropdown.** On Browse, `$LWE drive click --role button --name "Provider: Steam Workshop"`. The menu lists Steam Workshop (checked), and Wallhaven and Git repositories as disabled `Coming soon` items.
- **Backend missing.** Without the fake backend on `PATH`, Steam has `img "Needs attention"` and `button "Install backend"`, which opens the install docs in a new tab (`curl -s http://127.0.0.1:<cdp>/json/list`).
- **Unavailable.** With an empty `HOME`, Steam has `img "Needs attention"` and `No Steam library with Wallpaper Engine wallpapers was found`, and the library's empty state has a `Providers` button that opens `#/settings`.
- **Source.** On Installed, click a Workshop card's heading: the details panel shows `button "Steam Workshop, open Workshop item <id>"`, which opens `https://steamcommunity.com/sharedfiles/filedetails/?id=<id>` in a new tab. A preset shows `Source Steam Workshop Preset` and no remove button.

## Gotchas

- Backend detection runs in the main process, so changing `PATH` needs a relaunch, not a reload. The check is remembered for 5 s.
- Steam reads `ready` until its first scan, so its row may flip to Unavailable a moment after launch. That is the status change being announced, not flicker.
- The sidebar's `Browse` and the Browse page's Discover/Browse toggle share a name. Scope with `--within "[data-slot=sidebar]"` or `--within main`.
- The Source link and Install backend open a tab in the headless browser. Close it (`/json/close/<id>`) before the next screenshot, or `drive` may attach to it.
