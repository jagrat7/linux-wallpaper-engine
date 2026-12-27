# Apply wallpaper

Applying a wallpaper launches a `linux-wallpaperengine` process that renders it as the desktop background on one display or all of them. Once it's running, the status bar shows the active title and lets the user pause, mute or stop it. Per-wallpaper overrides change the arguments the process starts with. Displays shows what runs on each monitor, and changes it.

## Sub-features

- `apply-tile`: the button on a wallpaper's tile in Installed, and in Browse once it is downloaded, does what the details panel's main button does: `Apply <title>`, or `Apply to <screen> <title>` for the remembered screen, then `Stop <title>`. A failure shows on the tile for 8 seconds, or in the details panel while that is open. An application wallpaper has no button: nothing on Linux draws it.
- `apply-primary`: the details panel's main button applies to the remembered screen, or to all displays (label `Apply` or `Apply · <screen>`).
- `apply-screen`: the split-button chevron lists each display (`DP-1`, ...) and `All displays`.
- `apply-stop`: once the wallpaper is active, the same button reads Stop and the chevron offers `Stop on <screen>` / `Stop all`.
- `statusbar-controls`: the footer has a `group` per screen with the active title or playlist, `Pause wallpaper`/`Resume wallpaper` and `Stop wallpaper`, and one `Mute`/`Unmute` for all of them.
- `apply-overrides`: the details panel's Settings section (Scaling, Volume, mouse, parallax and particle switches, plus custom properties) saves to the `wallpaper_overrides` table in `library.db`, by wallpaper id, and changes the next spawn's argv.
- `apply-window-mode`: with Settings → `Window mode` on, the wallpaper opens as a normal window (`--window WxHxXxY`) instead of `--screen-root`.
- `displays-view`: `/displays` draws the monitors to scale, where they are, each with its wallpaper. When positions are not known (a detection fallback, or monitors on top of each other) they are in a row.
- `displays-control`: click a monitor, or `All displays`, then `Choose wallpaper`, `Playlist`, `Random`, `Pause`/`Resume` or `Stop` in the panel below. The panel also has the wallpaper's overrides, which apply wherever that wallpaper shows, or `Edit playlist` on a monitor that plays one. `?screen=<name>` (or `all`) keeps the selection. In window mode, one `Window` stands in for the monitors, and the picker and `Random` leave out still images, which cannot open in it.
- `apply-image`: an image wallpaper (`kind` `image`, from the local, Wallhaven, dharmx or bjarneo providers) is shown with `swaybg --output <screen> --image <file> --mode <fill|fit|stretch>`, one process per screen, so the other screens keep what they show. Its details panel shows only the Scaling override: no audio, mouse, parallax, particle or custom property rows, and no compatibility section. Window mode refuses images. See `docs/adr/0010-swaybg-draws-images.md`.
- `apply-random-tray`: the tray menu's `Random Wallpaper` / `Pause` / `Resume` / `Stop Wallpaper`. Desktop target only, and it can't be driven over CDP.

## How to get to it (user POV)

- Installed or Browse → hover a tile, or reach it with Tab → `Apply`.
- Installed → click a card → `Apply` in the details panel, or its chevron → a display.
- The status bar at the bottom of every page, for an active wallpaper.
- Bottom bar `Displays` → a monitor → the panel's buttons.
- The system tray menu, only when `System tray` is on, in the desktop target.

## Driving it with lwe

Preconditions:

- `$LWE doctor` is healthy and `linux-wallpaperengine` is on PATH (`command -v linux-wallpaperengine`).
- `$LWE host-programs` reports `existed before launch (never touch): 0`. **If it isn't 0, stop and ask the user.** Applying to their screen kills their running wallpaper.
- Tell the user that this recipe changes their visible desktop wallpaper while it runs, unless you use window mode (below).
- To keep the desktop untouched, prefer window mode: in Settings, `$LWE drive click --row "Window mode"`. The wallpaper then opens as its own window. Remember that Stop in window mode runs a system-wide `pkill`, which is only safe because the host program count above is 0.

- **Before.** Run `$LWE drive text --css footer`, which prints `<screen> No active wallpaper`. `$LWE db "SELECT * FROM screen_state"` shows no rows.
- **Open details.** Search for and click a wallpaper titled `$T`, as in `installed-library.md`. Run `$LWE drive wait --role button --name Apply --within aside`.
- **Apply to one display.** Open the chevron and pick the display. The chevron is the unnamed button right after Apply: run `$LWE drive click --css 'xpath=//aside//button[starts-with(normalize-space(.),"Apply")]/following-sibling::button[@aria-haspopup="menu"]'`, then `$LWE drive snapshot --css '[role=menu]'` to read the display names, then `$LWE drive click --role menuitem --name DP-1 --exact`. The button shows `Applying...`, then switches to the stop state. Run `$LWE drive wait --role button --name "Stop wallpaper" --within footer`, and the footer text contains `$T`.
- **From the tile.** Run `$LWE drive click --role button --name "Apply $T"`. The button spins, then reads `Stop $T`; the footer shows `$T` and `$LWE drive count --css '#wallpaper-details'` prints `0`. Clicking `Stop $T` ends it.
- **Process side effect.** Run `pgrep -af linux-wallpaperengine`. Exactly one new process exists with `--screen-root DP-1 --bg <workshop id or path>` (or `--window ...` in window mode). `$LWE host-programs` lists it under "started by this run". `$LWE db "SELECT screen, wallpaper_id, paused FROM screen_state"` has a `DP-1` row naming the wallpaper's id, and its `wallpapers.last_applied_at` is stamped.
- **Pause / resume.** Run `$LWE drive click --role button --name "Pause wallpaper"`. The button becomes `Resume wallpaper`, and `ps -o stat= -p <pid>` shows `T` (SIGSTOP). Click `Resume wallpaper` and the stat leaves `T`.
- **Mute.** Run `$LWE drive click --role button --name Mute --exact`. The button becomes `Unmute` and `$LWE store settings | jq .silent` is `true`. The running process is respawned with `--silent` (check `pgrep -af`).
- **Override.** In the open details panel, `$LWE drive click --row "Disable parallax effect"`. `$LWE db "SELECT * FROM wallpaper_overrides"` gets a row for the wallpaper id with `"disableParallax":true`. Re-apply, and the argv contains `--disable-parallax`.
- **Displays.** Run `$LWE drive goto /displays`. The map has `button "DP-1, $T"` instead of `"DP-1, No wallpaper"`. Click it, then `Choose wallpaper` within `main`: `dialog "Choose a wallpaper"` has a search and the library. Clicking a card closes it and replaces the wallpaper on `DP-1` only.
- **Stop.** Run `$LWE drive click --role button --name "Stop wallpaper"`. The footer returns to `No active wallpaper`, the process from the side-effect step is gone (`pgrep -af linux-wallpaperengine`), and `screen_state` has no `DP-1` row.
- **Proof.** Before and after each step, capture `$LWE drive snapshot --css footer --path $A/<step>.aria.txt` and `$LWE drive screenshot --path $A/<step>.png`. Also save `pgrep -af linux-wallpaperengine > $A/<step>.procs.txt` and `$LWE db "SELECT * FROM screen_state" > $A/<step>.screens.txt`. In screen-root mode, a desktop screenshot (`grim $A/desktop.png` on Wayland) is the strongest evidence that the wallpaper actually rendered.

### Images, with a fake swaybg

To apply an image without touching the desktop, put a fake `swaybg` first on PATH for the launch: a script that logs its argv and `exec -a "swaybg $*" sleep 600`. After Apply, `pgrep -af '^swaybg '` shows one process per screen named, and `screen_state` has the image's `local:`, `wallhaven:`, `dharmx:` or `bjarneo:` id. Applying a Wallpaper Engine project to one screen and an image to another leaves both processes running; switching either screen kills only that screen's process.

### The image renderer, with a fake awww

The Configure dialog of each image provider (`#/settings?configure=local`, `wallhaven`, `dharmx` or `bjarneo`) has a `Renderer` row that picks what draws images: a dropdown (`combobox "Image renderer"`) with `Automatic`, `swaybg` and `awww`. With Automatic, the trigger reads `Automatic · <renderer in use>`. In the menu, every option says where it stands: a working one its version and source from ADR 0014 (`swaybg · 1.2.1 · pacman`, `awww · 0.12.1 · AUR awww-git`, or `not from a package`), and one that cannot draw a word on why (`not installed`, `broken`, `too old`, `can't run here`). Under the row's name, one line shows when something needs saying about the chosen renderer: why it fell back, in amber; or why it cannot draw (`… is not installed`, `… does not start: …`, or `HostProgramState.unusable`), in red. A second amber line is the active renderer's `warning`: awww beside Wallpaper Engine, or other wallpaper tools running, such as `Omarchy's background`. Install, Reinstall, Update (for an `unusable` version), progress with Cancel, or How to install sits left of the dropdown while the chosen renderer's host program needs work. Apply with the active renderer's host program missing opens a dialog that names it and offers Install; Apply with it `unusable` shows the reason as a plain error under Apply, with no dialog.

- **Preconditions.** As for images above, plus a fake `awww-daemon` (`exec -a "awww-daemon $*" sleep 600`) and a fake `awww` that logs its argv and, for `query`, exits 0 only while `pgrep -f '^awww-daemon --namespace wallpaperx-'` finds the daemon. Both answer `--help` with exit 0, as the host program service's health check runs it. The host program service reads `awww img --help` (ADR 0014), so it must list `--namespace`, `--outputs`, `--resize` and `--transition-type`, or awww shows as `(version not supported)`. Add a `--no-cache` line to act as a current awww, or leave it out to act as awww 0.12.1, whose `img` refuses that flag. A fake `linux-wallpaperengine` and a fake Steam library under the temporary `HOME` give a Wallpaper Engine screen beside the image one.
- **Switch.** `$LWE drive click --row "Image renderer" --role combobox`, then `$LWE drive click --role option --name awww --exact`. `$LWE store settings` has `"imageRenderer": "awww"`. The image screen's swaybg is gone, one `awww-daemon --namespace wallpaperx-<hash> --no-cache` runs (`<hash>`: the first 8 hex digits of the SHA-256 of `<cache>/linux-wallpaper-engine`) with `XDG_CACHE_HOME=<cache>/linux-wallpaper-engine` (`/proc/<pid>/environ`), and the fake's log has `awww img --namespace wallpaperx-<hash> --outputs <screen> --no-cache --resize crop --transition-type fade <file>`, without `--no-cache` when the fake acts as 0.12.1. A `linux-wallpaperengine` on another screen keeps its pid.
- **Apply through awww.** Apply another image to the same screen: one more `awww img` line, the same daemon pid, and no `awww clear`.
- **Switch back.** Pick `swaybg`: the daemon stops and swaybg draws the screen; the Wallpaper Engine pid is still the same. `$LWE drive reload` keeps the choice.
- **Fallback.** Move the fake `awww` off PATH, wait 5 s for the lookup cache, reload, and pick `awww`. The row says `awww is not installed, so swaybg draws still images.` with Install, and the menu lists `awww · not installed`, and `logs/dev.log` has `[supervisor] awww is not installed, …`.
- **Install awww.** With a fake `pacman` that answers `-Si awww` and, for `-S awww`, writes the fake `awww` and `awww-daemon`, and a fake `pkexec` that runs only the fakes: click `Install` inside `[role=dialog]` on the Renderer row. The row shows the phase and Cancel, then the line and Install go away. The fake `pkexec` gets `pacman -S --noconfirm --color never awww`.
- **Too old.** A fake `awww` whose `img --help` lacks `--namespace`, and a fake `pacman` whose `-Qo <file>` says `is owned by awww-git 0.12.1.r5-1` and whose `-Qmq awww-git` exits 0 (an AUR build), with no swaybg on PATH. Each image provider's row in Settings shows `This version of awww cannot be used: …` with `Update`. Apply an image: that text shows under Apply, and no dialog opens. Update runs the fake AUR helper with `-S … --rebuild awww-git`; once it writes a full `awww`, the rows go back to Configure and the menu lists `awww · 0.12.1.r5 · AUR awww-git`.
- **Apply with the host program missing.** Pick awww with neither fake renderer on PATH (awww is then the active one). Apply an image: `dialog "awww is missing"` with `button "Install"`. Install there ends on `awww is installed`; Apply again logs `awww img … --outputs <screen> …`.

## Gotchas

- **Destructive to the user's desktop.** Apply in screen-root mode replaces whatever runs on that screen. Stop in window mode and the tray's `Stop Wallpaper` kill every `linux-wallpaperengine` on the machine. Always check `$LWE host-programs` first.
- A failed spawn (missing host program, a broken wallpaper) shows an inline error under Apply, or the install dialog (`<program> is missing`). A `linux-wallpaperengine` whose `--help` lacks a flag the app passes is refused before it starts, with "This version of linux-wallpaperengine cannot be used: …" under Apply (ADR 0014). An early exit within about 1 s is reported as failure, which is the behavior under test, not a harness bug.
- `Mute`, `Pause` and `Stop` in the footer are `[disabled]` while nothing is active, so assert them only after Apply.
- The details-panel Apply button's name changes: `Apply`, then `Apply · DP-1` once a screen has been remembered, then the stop label while active. Match with `starts-with` or re-snapshot.
- The tray can't be driven over CDP. Verify the tray only in the desktop target, by asking the user or with a desktop automation tool, and report it as such.
- Displays started together, as by `All displays`, share one `linux-wallpaperengine`, which pauses as a whole. Pausing one on the Displays page pauses the rest, and the panel says so.
- Cleanup kills host programs this run spawned even if you forgot to Stop, but Stop through the UI is part of the proof.
- **Never pick awww without a fake `awww-daemon` first on `PATH`** when awww is installed: the real daemon puts a surface on every real screen.
