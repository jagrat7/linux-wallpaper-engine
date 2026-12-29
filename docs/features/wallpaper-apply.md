# Apply wallpaper

Applying a wallpaper of any kind has Lovely, which ships with the app, draw it as the desktop background on one display or all of them. On Wayland one `lovely --daemon` draws every display, told over a socket; on X11 and in window mode each apply starts a process of its own. Once it's running, the status bar shows the active title and lets the user pause, mute or stop it. Per-wallpaper overrides change the arguments the process starts with. Displays shows what runs on each monitor, and changes it.

## Sub-features

- `apply-tile`: the button on a wallpaper's tile in Installed, and in Browse once it is downloaded, does what the details panel's main button does: `Apply <title>`, or `Apply to <screen> <title>` for the remembered screen, then `Stop <title>`. A failure shows on the tile for 8 seconds, or in the details panel while that is open. An application wallpaper has no button: nothing on Linux draws it.
- `apply-primary`: the details panel's main button applies to the remembered screen, or to all displays (label `Apply` or `Apply · <screen>`).
- `apply-screen`: the split-button chevron lists each display (`DP-1`, ...) and `All displays`.
- `apply-stop`: once the wallpaper is active, the same button reads Stop and the chevron offers `Stop on <screen>` / `Stop all`.
- `statusbar-controls`: the footer has a `group` per screen with the active title or playlist, `Pause wallpaper`/`Resume wallpaper` and `Stop wallpaper`, and one `Mute`/`Unmute` for all of them.
- `apply-overrides`: the details panel's Settings section (Scaling, Volume, mouse, parallax and particle switches, plus custom properties) saves to the `wallpaper_overrides` table in `library.db`, by wallpaper id, and changes the next spawn's argv.
- `apply-window-mode`: with Settings → `Window mode` on, the wallpaper opens as a normal window (`--window WxHxXxY`) instead of `--screen-root`.
- `displays-view`: `/displays` draws the monitors to scale, where they are, each with its wallpaper. When positions are not known (a detection fallback, or monitors on top of each other) they are in a row.
- `displays-control`: click a monitor, or `All displays`, then `Choose wallpaper`, `Playlist`, `Random`, `Pause`/`Resume` or `Stop` in the panel below. The panel also has the wallpaper's overrides, which apply wherever that wallpaper shows, or `Edit playlist` on a monitor that plays one. `?screen=<name>` (or `all`) keeps the selection. In window mode, one `Window` stands in for the monitors.
- `apply-image`: an image wallpaper (`kind` `image`, from the local, Wallhaven, dharmx or bjarneo providers) is shown as a project is, by its file (`--bg <file>`, or the daemon's `show` with `path`). A GIF or an animated WebP plays. Its details panel shows only the Scaling override: no audio, mouse, parallax, particle or custom property rows, and no compatibility section. See `docs/adr/0020-lovely-ships-with-the-app.md`.
- `apply-random-tray`: the tray menu's `Random Wallpaper` / `Pause` / `Resume` / `Stop Wallpaper`. Desktop target only, and it can't be driven over CDP.

## How to get to it (user POV)

- Installed or Browse → hover a tile, or reach it with Tab → `Apply`.
- Installed → click a card → `Apply` in the details panel, or its chevron → a display.
- The status bar at the bottom of every page, for an active wallpaper.
- Bottom bar `Displays` → a monitor → the panel's buttons.
- The system tray menu, only when `System tray` is on, in the desktop target.

## Driving it with lwe

Preconditions:

- `$LWE doctor` is healthy and `engine/lovely` exists (`bun run engine`). To run a fake or another build, set `WALLPAPERX_ENGINE` to its folder for the launch; one on PATH is only used without `engine/`.
- `$LWE backends` reports `existed before launch (never touch): 0`. **If it isn't 0, stop and ask the user.** Applying to their screen kills their running wallpaper.
- Tell the user that this recipe changes their visible desktop wallpaper while it runs, unless you use window mode (below).
- To keep the desktop untouched, prefer window mode: in Settings, `$LWE drive click --row "Window mode"`. The wallpaper then opens as its own window. Remember that Stop in window mode runs a system-wide `pkill`, which is only safe because the backend count above is 0.

- **Before.** Run `$LWE drive text --css footer`, which prints `<screen> No active wallpaper`. `$LWE db "SELECT * FROM screen_state"` shows no rows.
- **Open details.** Search for and click a wallpaper titled `$T`, as in `installed-library.md`. Run `$LWE drive wait --role button --name Apply --within aside`.
- **Apply to one display.** Open the chevron and pick the display. The chevron is the unnamed button right after Apply: run `$LWE drive click --css 'xpath=//aside//button[starts-with(normalize-space(.),"Apply")]/following-sibling::button[@aria-haspopup="menu"]'`, then `$LWE drive snapshot --css '[role=menu]'` to read the display names, then `$LWE drive click --role menuitem --name DP-1 --exact`. The button shows `Applying...`, then switches to the stop state. Run `$LWE drive wait --role button --name "Stop wallpaper" --within footer`, and the footer text contains `$T`.
- **From the tile.** Run `$LWE drive click --role button --name "Apply $T"`. The button spins, then reads `Stop $T`; the footer shows `$T` and `$LWE drive count --css '#wallpaper-details'` prints `0`. Clicking `Stop $T` ends it.
- **Process side effect.** Run `pgrep -af lovely`. Exactly one new process exists with `--screen-root DP-1 --bg <workshop id or path>` (or `--window ...` in window mode). `$LWE backends` lists it under "started by this run". `$LWE db "SELECT screen, wallpaper_id, paused FROM screen_state"` has a `DP-1` row naming the wallpaper's id, and its `wallpapers.last_applied_at` is stamped.
- **Pause / resume.** Run `$LWE drive click --role button --name "Pause wallpaper"`. The button becomes `Resume wallpaper`, and `ps -o stat= -p <pid>` shows `T` (SIGSTOP). Click `Resume wallpaper` and the stat leaves `T`.
- **Mute.** Run `$LWE drive click --role button --name Mute --exact`. The button becomes `Unmute` and `$LWE store settings | jq .silent` is `true`. The running process is respawned with `--silent` (check `pgrep -af`).
- **Override.** In the open details panel, `$LWE drive click --row "Disable parallax effect"`. `$LWE db "SELECT * FROM wallpaper_overrides"` gets a row for the wallpaper id with `"disableParallax":true`. Re-apply, and the argv contains `--disable-parallax`.
- **Displays.** Run `$LWE drive goto /displays`. The map has `button "DP-1, $T"` instead of `"DP-1, No wallpaper"`. Click it, then `Choose wallpaper` within `main`: `dialog "Choose a wallpaper"` has a search and the library. Clicking a card closes it and replaces the wallpaper on `DP-1` only.
- **Stop.** Run `$LWE drive click --role button --name "Stop wallpaper"`. The footer returns to `No active wallpaper`, the process from the side-effect step is gone (`pgrep -af lovely`), and `screen_state` has no `DP-1` row.
- **Proof.** Before and after each step, capture `$LWE drive snapshot --css footer --path $A/<step>.aria.txt` and `$LWE drive screenshot --path $A/<step>.png`. Also save `pgrep -af lovely > $A/<step>.procs.txt` and `$LWE db "SELECT * FROM screen_state" > $A/<step>.screens.txt`. In screen-root mode, a desktop screenshot (`grim $A/desktop.png` on Wayland) is the strongest evidence that the wallpaper actually rendered.

### Without touching the desktop

Launch with `WALLPAPERX_ENGINE` naming a folder that holds a fake `lovely`: a script that logs its argv and `exec -a "lovely $*" sleep 600`. Unset `WAYLAND_DISPLAY` too, as the fake does not speak the daemon's socket. After Apply, `pgrep -af '^lovely '` shows `--screen-root <screen> --bg <folder or file>`, and `screen_state` has the wallpaper's id, such as `local:<file>` for an image.

## Gotchas

- **Destructive to the user's desktop.** Apply in screen-root mode replaces whatever runs on that screen. Stop in window mode and the tray's `Stop Wallpaper` kill every `lovely` on the machine. Always check `$LWE backends` first.
- A failed start shows its reason under Apply: `Lovely could not start: …` with what it wrote last when the engine does not run on this system, or what it says about a wallpaper it cannot show. An early exit within about 1 s is reported as failure, which is the behavior under test, not a harness bug.
- `Mute`, `Pause` and `Stop` in the footer are `[disabled]` while nothing is active, so assert them only after Apply.
- The details-panel Apply button's name changes: `Apply`, then `Apply · DP-1` once a screen has been remembered, then the stop label while active. Match with `starts-with` or re-snapshot.
- The tray can't be driven over CDP. Verify the tray only in the desktop target, by asking the user or with a desktop automation tool, and report it as such.
- Displays started together, as by `All displays`, share one `lovely`, which pauses as a whole. Pausing one on the Displays page pauses the rest, and the panel says so.
- Cleanup kills backends this run spawned even if you forgot to Stop, but Stop through the UI is part of the proof.
