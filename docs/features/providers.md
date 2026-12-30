# Providers

Settings has a Providers section listing every provider the app knows: Steam Wallpaper Engine, Wallhaven, dharmx, bjarneo and Local folders. Installed providers come first.

Each provider is one row like any other setting. The left side shows the icon and name, with why it cannot be used under it, cut off after two lines (hover for the full text). The right side has the wallpaper count, when there are any, and **Configure** (an arrow, named `Configure <provider>`; a click anywhere on the row presses it). It opens a dialog with the wallpaper count and why the provider is unavailable; Local folders adds its folder list. `#/settings?configure=<provider>` opens it directly. A provider not in this version (none today) says **Coming soon** instead.

Nothing is installed from here: Lovely, which draws every wallpaper, ships with the app (ADR 0020).

The Browse page picks one provider at a time from the icons at the start of its bar. Changing it clears the search and closes the open wallpaper. A Workshop wallpaper's settings have `Open its Workshop page`, which opens it in Steam.

## Sub-features

- `providers.settings`: Settings → Providers lists every provider, installed ones first.
- `providers.unavailable`: with no Steam library, Steam's row and Configure say why.
- `providers.local-folders`: Local folders' Configure lists the folders, adds one through the system folder picker, and removes one, leaving its files alone. See `local-folders.md`.
- `providers.coming`: a provider not built yet is greyed out, with a Coming soon badge. Every provider is built today.
- `providers.browse-source`: the icons in Browse's bar pick the provider. While Steam is closed its icon is dimmed and starts Steam.
- `providers.workshop-page`: `Open its Workshop page` in a wallpaper's settings opens the Workshop item in Steam.

## How to get to it (user POV)

- Bottom bar → Settings → Providers (the first section).
- The library's empty state → Providers.
- Bottom bar → Browse → the icons at the start of the bar.

## Driving it with lwe

You need a temporary `HOME` holding a fake Steam library. Under `$HOME/.local/share/Steam/steamapps/`:

- one wallpaper in `workshop/content/431960/<id>/`
- one preset in `common/wallpaper_engine/assets/presets/<name>/`

Each needs a `project.json` with a `title`, and a `preview.jpg`. Launch with `HOME=... $LWE launch web`.

Scope every click with `--within "#providers"`, because the bottom bar has an `Installed` button.

- **Configure.** Click `Configure Steam Wallpaper Engine`. `$LWE drive snapshot --css "[role=dialog]"` shows `dialog "Steam Wallpaper Engine"` with `Wallpapers N`.
- **Local folders.** Open `#/settings?configure=local` and add folders as in `local-folders.md`. The dialog lists each folder, truncated from the left, with `Remove <path>`. Removing one drops the wallpaper count and leaves the files.
- **Unavailable.** With an empty `HOME`, Steam's row and Configure's alert say `No Steam library with Wallpaper Engine wallpapers was found`. The library's empty state has a `Providers` button that opens `#/settings`.
- **Source.** On Browse, `group "Source"` holds buttons for Steam Wallpaper Engine, Wallhaven, dharmx and bjarneo; Local folders has no online catalog, so it is not there. Clicking one goes to `#/workshop?remote=<id>`, clears the search and closes the open wallpaper. The trash button in a downloaded item's settings says `Unsubscribe` for Steam and `Delete download` for Wallhaven, dharmx and bjarneo.
- **Workshop page.** On Installed, open a Workshop wallpaper's settings. `Open its Workshop page` opens `https://steamcommunity.com/sharedfiles/filedetails/?id=<id>` in a new tab. A preset has neither that button nor a remove button.

## Gotchas

- Never click `Add folder` in a headless run: Electron opens the system folder picker on the real desktop.
- Steam reads `ready` until its first scan, so its row may flip to Unavailable a moment after launch. That is the status change being announced, not flicker.
- The Workshop link opens a tab in the headless browser. Close it (`/json/close/<id>`) before the next screenshot, or `drive` may attach to it.
