# Providers

Settings has a Providers section that lists every provider the app knows: Steam Workshop, Wallhaven, Git repositories and Local folders. Installed providers come first, with their status, the backend they need and their wallpaper count; the rest are muted, either missing a backend (with a link to install it) or not in this version yet. The Browse page picks one provider at a time from a dropdown in its header. Every library card carries a chip saying where the wallpaper came from, and the details panel has a Source row with the Workshop item and an Open in Steam link, or says a preset ships with Wallpaper Engine.

## Sub-features

- `providers.settings`: Settings → Providers lists every provider, installed ones first.
- `providers.backend-missing`: with no `linux-wallpaperengine` on PATH, Steam is Not installed, with How to install.
- `providers.unavailable`: with the backend but no Steam library, Steam is Unavailable with the reason.
- `providers.coming`: providers not built yet are greyed, with a disabled Set up and a tooltip.
- `providers.browse-dropdown`: the Browse page header picks the provider; providers with no remote yet are listed but disabled.
- `providers.source-badge`: library cards show Workshop or Preset.
- `providers.source-row`: the details panel shows Source and the Workshop item or preset, with Open in Steam.

## How to get to it (user POV)

- Sidebar → Settings → Providers (the first section).
- The library's empty state → Providers.
- Details panel → Source → the provider name.
- Sidebar → Browse → the provider dropdown; or Settings → Providers → Browse on an installed provider.

## Driving it with lwe

Preconditions: a temporary `HOME` holding a fake Steam library, and a fake `linux-wallpaperengine` (a script that runs `exec -a "linux-wallpaperengine $*" sleep 100000`) in a folder you can put first on `PATH`. Under `$HOME/.local/share/Steam/steamapps/`, put one wallpaper in `workshop/content/431960/<id>/` and one preset in `common/wallpaper_engine/assets/presets/<name>/`, each with a `project.json` holding a `title` and a `preview.jpg`. Launch three times: `HOME=... PATH=<fake bin>:$PATH $LWE launch web`, then without the fake bin on `PATH`, then with an empty `HOME` and the fake bin.

- **Settings.** `$LWE drive click --role button --name Settings --exact`. `$LWE drive snapshot --css "#providers"` shows `article "Steam Workshop"` first (`Installed`, `code: linux-wallpaperengine`, `img "installed"`, `N wallpapers`, `button "Browse"`), then Wallhaven, Git repositories and Local folders, each `Coming soon`.
- **Browse from Settings.** Click `Browse` inside `#providers`: `$LWE drive url` ends with `#/workshop?remote=steam`.
- **Dropdown.** On Browse, `$LWE drive click --role button --name "Provider: Steam Workshop"`. The menu lists Steam Workshop (checked), and Wallhaven and Git repositories as disabled `Coming soon` items.
- **Coming.** `$LWE drive hover --css "article[aria-label=Wallhaven] span[tabindex='0']"`, then `$LWE drive text --role tooltip` prints `Not available in this version yet`.
- **Backend missing.** Without the fake backend on `PATH`, Steam sorts after installed providers as `Not installed`, with `img "missing"` and `button "How to install"`, which opens the install docs in a new tab (`curl -s http://127.0.0.1:<cdp>/json/list`).
- **Unavailable.** With an empty `HOME`, Steam is `Unavailable` with `No Steam library with Wallpaper Engine wallpapers was found`, and the library's empty state has a `Providers` button that opens `#/settings`.
- **Source.** On Installed, every card shows a `Workshop` or `Preset` chip. Click a Workshop card's heading: the details panel shows `button "Steam Workshop"` (opens `#/settings`) and `button "<id>, open in Steam"`, which opens `https://steamcommunity.com/sharedfiles/filedetails/?id=<id>` in a new tab. A preset shows `Preset Ships with Wallpaper Engine` and no remove button.

## Gotchas

- Backend detection runs in the main process, so changing `PATH` needs a relaunch, not a reload. The check is remembered for 5 s.
- Steam reads `ready` until its first scan, so its row may flip to Unavailable a moment after launch. That is the status change being announced, not flicker.
- The sidebar's `Browse` and the Browse page's Discover/Browse toggle share a name. Scope with `--within "[data-slot=sidebar]"` or `--within main`.
- Open in Steam and How to install open a tab in the headless browser. Close it (`/json/close/<id>`) before the next screenshot, or `drive` may attach to it.
