# Settings

The Settings page holds the global preferences that apply to every wallpaper (performance, audio, display, appearance) and the app's own behavior (tray, startup, debug, window mode). It has no visible title. Its sections sit in three columns from 1024px wide, two from 768px and one below that, with thin lines between columns and sections, and at the app's starting size (1200x800) it all fits above the bottom bar. Every change saves to the store immediately and survives a restart. `Reset to defaults`, under the last column, restores everything.

## Sub-features

- `settings-toggle`: switches such as `Pause on fullscreen apps`, `Mute`, `Mouse interaction` and `Displays in bottom bar` save at once. `Mouse interaction`, `Parallax`, `Particles` and `Mute when another app plays sound` say what happens when they are on, so they store the opposite in `disableMouse`, `disableParallax`, `disableParticles` and `noAutomute`. `Start in tray` and `Close to tray` show under `System tray` while it is on, and `Window size` under `Window mode` while that is on. With `Displays in bottom bar` off, the bottom bar keeps only its page buttons. `Auto-hide bars` (`None`, `Top`, `Bottom`, `Both`) picks which bars stay out of sight until the pointer is within 16px of their edge of the window: the filter bar at the top, the bottom bar at the bottom.
- `settings-select`: comboboxes such as `Maximum FPS`, `Scaling` and `Theme` save at once.
- `settings-slider`: the `Volume` slider saves.
- `settings-tiles`: the size of the tiles is not on this page. `Tiles` (`Compact`/`Medium`/`Large`), at the end of the sort menu on Installed, Browse and the playlist editor, saves `wallpaperGridDensity` for every grid and leaves the menu open.
- `settings-reset`: `Reset to defaults` (no confirmation) restores `DEFAULT_SETTINGS` (`packages/contracts/src/app.ts`).
- `settings-persist`: values survive a reload and a relaunch of the main process.
- `settings-mute-statusbar`: the status bar's `Mute`/`Unmute` button flips the same `silent` setting.

## How to get to it (user POV)

- Bottom bar `Settings` (`/settings`).
- The scan reminder banner's `Go to Settings` link.
- The status bar `Mute` button, for `silent` only.

## Driving it with wpx

Preconditions:

- `$WPX doctor` is healthy. This is a fresh run, so `$WPX store settings` shows `DEFAULT_SETTINGS`, which the store writes at startup.
- `A=$(readlink -f /tmp/wpx-verify/current)/artifacts/settings` is set.

- **Open.** Choose Settings. Run `$WPX drive click --role button --name Settings --exact`, then `$WPX drive wait --role heading --name Settings --exact`. Sections `Providers`, `Compatibility`, `About`, `General`, `Audio`, `Display` and `Appearance` are visible.
- **Before state.** Run `$WPX drive attr --row Mute --attr aria-checked`, which prints `false`. Then run `$WPX store settings | jq .silent`, which prints `false`. Capture `$WPX drive screenshot --row Mute --path $A/01-before.png`.
- **Toggle.** Flip `Mute`. Run `$WPX drive click --row Mute`. `$WPX drive attr --row Mute --attr aria-checked` prints `true`, and after about 1 s `$WPX store settings | jq .silent` prints `true`.
- **Persist.** Reload and re-read. Run `$WPX drive reload`, `$WPX drive wait --role heading --name Settings --exact`, then `$WPX drive attr --row Mute --attr aria-checked`, which still prints `true`. Capture `$WPX drive snapshot --css main --path $A/02-after-reload.aria.txt`, `$WPX drive screenshot --row Mute --path $A/02-after-reload.png` and `$WPX store settings > $A/03-settings.json`.
- **Select.** Change the theme. Run `$WPX drive click --row Theme --role combobox`; the listbox options are `Light`, `Dark`, `Steam`, `System` and `Hard Light`. Then run `$WPX drive click --role option --name Dark`. The combobox reads `Dark`, `$WPX store settings | jq .theme` prints `"dark"`, and the page renders dark. To screenshot it, run `$WPX drive screenshot --row Theme --role combobox --path $A/04-theme-dark.png`. `--row` defaults to the `switch` role, so pass `--role` for other controls.
- **Tiles.** On Installed, open the sort menu (`$WPX drive click --role button --name Name --exact`), then run `$WPX drive click --role menuitemradio --name Compact`. The menu stays open, the grid behind it shows more columns, and `$WPX store settings | jq .wallpaperGridDensity` prints `"compact"`.
- **Status bar mute.** The footer `Mute`/`Unmute` button is disabled while no wallpaper is active, so drive it only after an Apply (see `wallpaper-apply.md`). Run `$WPX drive click --role button --name Mute --exact --within footer`. The button becomes `Unmute`, and the `Mute` row and `jq .silent` both flip. If you didn't apply a wallpaper, report `settings-mute-statusbar` as skipped.
- **Reset.** Choose `Reset to defaults`. Run `$WPX drive click --role button --name "Reset to defaults"`. It applies immediately with no confirmation dialog. `Mute` returns to unchecked, and `$WPX store settings | jq '{silent,theme,wallpaperGridDensity}'` prints `false`, `"system"`, `"medium"`. Capture `$WPX drive snapshot --css main --path $A/05-after-reset.aria.txt` and `$WPX store settings > $A/05-after-reset.settings.json`.

## Gotchas

- Switches are named after their row, but the `Volume` slider and most comboboxes have **no accessible name**. Reach those with `--row` and the exact visible text, such as `--row Theme --role combobox`.
- `Launch on startup` writes `~/.config/autostart/<name>.desktop` in the **real** home (it uses `app.getPath('home')`, not XDG). Don't toggle it unless that is the feature under test, and turn it back off before cleanup.
- `System tray`, `Close to tray` and the tray menu only exist in the desktop target. In the web target they save but have no visible effect.
- `Scan` in Compatibility launches `linux-wallpaperengine` once per wallpaper. That is slow and puts windows on the screen. Treat it as its own heavy feature, not a settings smoke test.
- `Window mode` changes how Apply and Stop behave. With it on, any Stop kills every backend on the machine. See `wallpaper-apply.md`.
- The theme default `System` follows the desktop (Omarchy/Hyprland/KDE/COSMIC) palette, so screenshots vary between machines.
