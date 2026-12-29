# Playlists

Playlists rotate through a set of wallpapers on a timer. Users create them in an editor (name, interval, order, overrides, selected wallpapers), apply them to one display or all of them, edit them, and delete them. Playlists are stored in the app's `library.db` (`playlists`, and `playlist_items`, each a wallpaper by id or a rule). An item can be the desktop theme's wallpapers, and any item can play with some themes only, so a playlist follows the desktop's theme (docs/adr/0016-every-playlist-is-smart.md). On the first launch after the upgrade, the import `steam_playlists` copies the playlists in Steam Wallpaper Engine's `config.json` into it, without changing that file, and records itself in `completed_imports`.

The app runs the rotation itself (docs/adr/0006-playlist-rotation-on-effect-fibers.md): one rotation per screen, saved in `playlist_rotations`, and at every switch tells the one `lovely --daemon` what to show on that screen (docs/adr/0018-one-engine-for-every-screen.md; a process per item on X11 and in window mode). Nothing passes `--playlist`, and nothing writes Steam's `config.json`.

## Sub-features

- `playlist-list`: `/playlists` lists each playlist as a row: a tile with its name, and icons with its count, interval and whether it shuffles, drawn from its pictures laid over each other (at most 16, spread over the playlist), then a carousel of those pictures. `Apply`, its display menu and the actions menu show on the tile while the row is hovered or has keyboard focus, or always on a touch screen.
- `playlist-search`: `Search playlists...` in the bar at the top narrows the rows. Ctrl+F focuses it.
- `playlist-create`: `New playlist` in that bar → the editor (`/playlists/editor`) → select wallpapers in the grid, and set the name, interval, `Shuffle` and `Overrides` in the section beside it → `Save`.
- `playlist-order`: the section lists the playlist's wallpapers as numbered tiles, and the one under the pointer grows. Dragging one, or Space and the arrow keys, changes the play order. A click scrolls the grid to it, and its × removes it. A wallpaper that is in the playlist twice has two tiles.
- `playlist-edit`: the row's actions menu → `Edit` opens the editor with `?id=<playlist id>` and saves changes. A wallpaper that is no longer installed shows as a `Not installed` tile, which can be removed.
- `playlist-delete`: the row's actions menu → `Delete` removes the playlist immediately, with no confirmation.
- `playlist-apply`: a click anywhere on the row's tile, which is its `Apply` (or chevron → display), starts one rotation per screen, each showing the first item as a wallpaper of its own.
- `playlist-rotate`: every interval the screen's backend is replaced with the next item. The row outlines the item each screen shows (green playing, amber paused).
- `playlist-controls`: `Next wallpaper` and `Previous wallpaper` in the row's `⋮` menu while it plays (all its screens) and in the status bar (the shown screen), and in the tray while a playlist rotates. Pause in the status bar or tray freezes the backend and the clock; resume continues with the time left.
- `playlist-manual-apply`: applying a wallpaper on a rotating screen ends its rotation first.
- `playlist-theme`: `Add desktop theme` in the editor adds a `Desktop theme` chip with the current theme's name and how many wallpapers it has. The row then shows `Follows your theme`, and its carousel what plays now.
- `playlist-when`: the sun and moon button on a chip picks when it plays: `Every theme`, `Dark themes`, `Light themes` or themes by name. The menu stays open while names are ticked. The chip shows the choice.
- `playlist-autostart`: `Auto-start` in the editor picks the desktop themes that start the playlist by itself: `Off`, `Every theme`, `Dark themes`, `Light themes` or some by name. Turning it on adds the `Desktop theme` chip. The row then shows `Auto-starts: <themes>`. Switching the desktop to such a theme starts it on every screen; one already playing is left on its screens.
- `playlist-follow`: switching the desktop's theme while a playlist plays changes its wallpapers within a second. The one showing stays if it still belongs; otherwise the new theme's first one shows at once.
- `playlist-theme`: the dashed `Add desktop theme` tile at the end of the order adds a `Desktop theme` tile, first, with the current theme's name and how many wallpapers it has. The row then has a palette icon (`Follows your theme`), and its carousel shows what plays now.
- `playlist-when`: the button at the bottom right of a tile picks when it plays: `Every theme`, `Dark themes`, `Light themes` or themes by name. The menu stays open while names are ticked. The button stays on a tile with a choice, as a moon, a sun or both.
- `playlist-autostart`: `Auto-start` in the section picks the desktop themes that start the playlist by itself: `Off`, `Every theme`, `Dark themes`, `Light themes` or some by name. Turning it on adds the `Desktop theme` tile. The row then shows a lightning icon with the themes. Switching the desktop to such a theme starts it on every screen; one already playing is left on its screens.
- `playlist-follow`: switching the desktop's theme while a playlist plays changes its wallpapers within a second. The one showing stays if it still belongs; otherwise the new theme's first one shows at once.
- `playlist-day-night`: `Day and night` in the section splits the playlist into two lists that take turns: at sunrise and sunset, unless set times are picked, or with the desktop's light and dark theme. `Day` and `Night` pick the list shown, which the grid fills. Each list keeps its own place, and can hold the `Desktop theme` tile. The sun is followed over the city of the system's timezone, read from tzdata's `zone.tab`, until the user answers `Use your location for sunrise and sunset?`. `Allow` looks their city up online, once, from their internet address; `Type my city` finds it by name in the list the app ships (`assets/cities.tsv`, written by `scripts/cities.ts`); `Not now` stays with the timezone. The answer is the setting `city`, for every playlist, and the pin button changes it. The row counts both lists and marks the night's wallpapers with a moon.
- `playlist-cancel`: `Cancel` in the editor discards the draft.

## How to get to it (user POV)

- Bottom bar `Playlists`, then `New playlist`, a row's tile, or a row's `⋮` menu.
- A screen's spot in the status bar shows the wallpaper on it and the playlist it comes from, with previous, pause and next. Stop there ends the rotation and clears the screen. The rows have no Stop.

## Driving it with lwe

Preconditions:

- `$LWE doctor` is healthy. `$LWE db "SELECT * FROM playlists"` reads the run's playlists. `$LWE steam-config path` prints the Steam config, with the backup taken at launch, if there is one.
- Use a run-scoped name: `P=lwe-verify-$(basename $(readlink -f /tmp/lwe-verify/current))`. Run `$LWE drive count --role heading --name "$P" --exact`, which must print `0`.
- Row XPath helper: `ROW="xpath=//h3[text()=\"$P\"]/ancestor::div[.//button[@aria-haspopup=\"menu\"]][1]//button[@aria-haspopup=\"menu\"]"`. Use `--nth 0` for the Apply chevron and `--nth 1` for the `⋮` actions menu.

- **Open the editor.** Run `$LWE drive goto /playlists`, then `$LWE drive click --role button --name "New playlist"`. `$LWE drive url` ends with `#/playlists/editor`, and `heading "New Playlist"` is visible.
- **Fill.** Run `$LWE drive fill --role textbox --name "Playlist Name" --value "$P"`. Select two wallpapers by clicking their card headings: `$LWE drive click --role heading --name "<title>" --exact`, twice with different titles. Each gets a tick in its top left corner; tiles here have no Apply button. The section beside them says `2 wallpapers`.
- **Save.** Run `$LWE drive click --role button --name Save --exact`. The app returns to `/playlists`, and `$LWE drive wait --role heading --name "$P" --exact` succeeds. The tile shows `2` beside a picture icon and `1 min` beside a clock.
- **Side effect.** Run `$LWE db "SELECT name, delay FROM playlists WHERE name = '$P'"` and `$LWE db "SELECT i.position, i.wallpaper_id FROM playlist_items i JOIN playlists p ON p.id = i.playlist_id WHERE p.name = '$P' ORDER BY i.position"`: one row with `delay` 1 (minutes, whatever unit the editor shows), two items. `$LWE steam-config diff` prints `unchanged since launch`: the app never writes Steam's config.
- **Persist.** Run `$LWE drive reload`, then `$LWE drive wait --role heading --name "$P" --exact`.
- **Edit.** Run `$LWE drive click --css "$ROW" --nth 1`, then `$LWE drive click --role menuitem --name Edit`. The editor opens with the name prefilled. Change the interval, save, and confirm the row and the `playlists` row both show the new delay.
- **Apply (optional, follows the `wallpaper-apply.md` preconditions, and the rotation recipe below).** Run `$LWE drive click --css "$ROW" --nth 0`, then `$LWE drive click --role menuitem --name <display> --exact`. The footer shows `$P › <first item>`, a backend appears with `--screen-root <display> --bg <first item's folder>` and no `--playlist`, and `$LWE db "SELECT * FROM playlist_rotations"` has one row, `waiting`. `$LWE steam-config diff` still prints `unchanged since launch`. Stop it from the footer `Stop wallpaper`.
- **Delete (also the fixture cleanup).** Run `$LWE drive click --css "$ROW" --nth 1`, then `$LWE drive click --role menuitem --name Delete`. `$LWE drive wait --role heading --name "$P" --exact --state hidden` succeeds, and the `playlists` row is gone. A rotation of it ends, and its screen keeps the wallpaper it shows (`screen_state.playlist_id` is null).

### Rotation, controls and crashes, with a fake backend

This machine may have no `lovely`, Steam library or second monitor. Build them under a temporary `HOME` and launch with it, so nothing real is touched:

- `HOME=$TMP/home`, with wallpaper folders under `$HOME/.local/share/Steam/steamapps/workshop/content/431960/<id>/` (`project.json` with a `title`, a `preview.jpg`) and a Steam config at `$HOME/.local/share/Steam/steamapps/common/wallpaper_engine/config.json` holding a playlist of their folders with `"delay": 0.25` (15 s).
- A fake `lovely` first on `PATH` that appends its arguments to a log and runs `exec -a "lovely $*" sleep 100000`, so `--screen-root` patterns find it and pause shows state `T`.
- To test the upgrade, put an `active-wallpapers.json` naming the playlist on a screen in `$LWE_VERIFY_ROOT/<run id>/config/Linux Wallpaper Engine/`, start a fake `--screen-root <screen> --playlist <name>` backend by hand (the old release, killed), then `LWE_RUN_ID=<run id> $LWE launch web`.

Then check:

- **Upgrade.** The hand-started `--playlist` backend is gone, the screen shows the item it saved, and `playlist_rotations` has its row. The log shows a new `--bg` backend every interval, one at a time.
- **Controls.** Footer `Pause wallpaper`: the backend is in state `T`, the row is `paused` with `remaining_ms`; no switch while paused. `Resume wallpaper`: the switch comes `remaining_ms` later. `Next wallpaper` / `Previous wallpaper` in the row's `⋮` menu and the footer switch at once and restart the interval.
- **Manual apply.** Installed → a wallpaper → `Apply` on a rotating screen: its row is gone, `screen_state.playlist_id` is null, and no switch follows.
- **Kill during the wait.** SIGKILL Electron's main process (the one whose environ has the run's `XDG_CONFIG_HOME`; backends keep running), copy `$RUN/config` into a new run folder, remove the `current` symlink, and launch that run before the deadline: the left backend is replaced by one showing the same item, and the switch comes at the saved `due_at`.
- **Kill during the apply.** Watch the backend log and SIGKILL Electron as soon as a new line appears: the row is `applying`. After relaunching the copy, the screen shows that item, with one backend.
- **Quit and relaunch.** SIGTERM Electron: no backend remains and the row does not change. Relaunch a copy after `due_at`: exactly one switch, then a full interval.

### Following the desktop's theme

On the same throwaway machine, with a fake `swaybg` beside the fake `lovely`, and `XDG_CURRENT_DESKTOP=Hyprland OMARCHY_PATH=/usr/share/omarchy` in the launch's environment on a machine with Omarchy (its themes are only read), or themes of your own in `$HOME/.config/omarchy/themes/<theme>/backgrounds/`.

- **Set a theme** as `omarchy theme set` does, without running it: `mkdir -p $HOME/.local/state/omarchy/current && echo everforest > $HOME/.local/state/omarchy/current/theme.name`. To see the app's colors follow too, copy the theme's `colors.toml` into `current/theme/` first. **Never run the real `omarchy theme set`**: it changes the user's desktop.
- **Create.** In the editor pick a wallpaper, then `$LWE drive click --role button --name "Add desktop theme"`. The tile reads `everforest · <count>`. `$LWE drive click --css '[aria-label="When <title> plays"]'` opens a tile's menu, and `--role menuitemcheckbox --name everforest` keeps it for that theme.
- **Side effect.** `$LWE db "SELECT position, kind, wallpaper_id, plays_when FROM playlist_items"` has a `theme` row with no wallpaper, and the pick's `{"themes":["everforest"]}`.
- **Switch while it plays.** Apply it, step to one of the theme's wallpapers, then write `gruvbox` into `theme.name`. Within a second the `swaybg` line in the backend log shows a Gruvbox image, `sequence` in `playlist_rotations` holds Gruvbox's wallpapers and not the Everforest pick, and the row's carousel and the footer follow.
- **Auto-start.** In the editor `$LWE drive click --role button --name Auto-start`, then `--role menuitemradio --name "Every theme"`, and save. `start_when` in `playlists` is `{}` and nothing plays. Switch the theme: within a second the backend log shows the new theme's first wallpaper and the footer the playlist. Stop it, or apply another wallpaper: that stays until the next switch. `$LWE db "SELECT * FROM seen_theme"` holds the theme last seen to.
- **Light or dark on Omarchy** comes from `current/theme/colors.toml`, not the portal: copy a light theme's there before writing `theme.name`, and a `Light themes` playlist starts although the portal says dark.
- **Switch while closed.** SIGTERM Electron, change `theme.name`, and relaunch on a copy of the config: the new theme's first wallpaper shows.
- **Another system.** Write `$RUN/config/wallpaperx/theme.json` while the app runs, such as `{ "name": { "file": "~/walls/current" }, "wallpapers": ["~/walls/{name}"] }`. The playlist takes those up. A broken file says why in Settings → Providers → Desktop themes, and removing it brings Omarchy's back.
- **Proof.** Capture `$LWE drive snapshot --css main --path $A/<step>.aria.txt` and `$LWE drive screenshot --path $A/<step>.png` after create, edit and delete, plus the diffs above.

## Gotchas

- **Applying starts real backends on real screens.** Use a temporary `HOME` and a fake backend, as above, unless the user asks otherwise. Nothing writes Steam's `config.json` any more; `steam-config diff` should always print `unchanged since launch`.
- **Every switch restarts the backend.** With a real backend, expect a moment between the old process stopping and the new one drawing.
- `lwe cleanup` kills the backends of its run, so copy `$RUN/config` before cleaning up when a second launch should find them left over.
- Delete has no confirmation dialog.
- Every row has the same two menu buttons, `Choose a display` and `More actions`. Use the XPath helper rather than `--nth` across the whole page.
- The tile's `Apply` covers its name, so hovering or clicking the `heading` through Playwright times out. Point at the row instead.
- Starting a playlist with `Shuffle` on saves its items in a new order, so its pictures change places.
- Editor selection uses the same virtualized grid as Installed. Search inside the editor before clicking an offscreen title.
