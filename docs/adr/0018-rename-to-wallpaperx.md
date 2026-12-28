# Rename every file and package to wallpaperx

Status: accepted.

The app was called Linux Wallpaper Engine up to 0.4. The display name became wallpaperX first, while folders, packages and commands kept the old one so nobody's install broke. We want the old name gone, so everything on a user's machine moves to `wallpaperx`, once, by itself.

## Decision

`src/main/utils/old-name.ts` moves the data on the first start, before the settings or the database are opened:

- **Take the old version's lock first.** It locks `~/.config/Linux Wallpaper Engine`. While it still runs, starting the new version shows the running one, as a second start always has. Two versions never fight over the screens.
- **Rename the folder, don't copy it.** One rename to `~/.config/wallpaperx` either happens or doesn't. A `wallpaperx` folder with anything in it is kept, and the old one is left alone. If the rename fails, the app goes on using the old folder and tries again next time.
- **Leave a link from the old name until the next start.** An AppImage that updates itself starts the new version before the old one has quit, and that one still writes to the old path.
- **Rewrite saved paths.** The settings are checked on each start, before they are opened. The database does it in an import of its own (`renamed_data_folder`), which stays owed until it succeeds. Neither changes anything while an old folder with its own data is still there.
- **Autostart** gets the new file name, and the old caches are deleted: they hold nothing worth keeping.

Packages: the `.deb` and `.rpm` declare that they replace `linux-wallpaper-engine`, so installing the new one removes the old one. There is no apt or dnf repository, so users get there from the app's update notice, as with any release. AppImages update from `latest-linux.yml`, which names the new file, and electron-updater writes it over the file the user has, whatever that is called.

## What stays for now

| Old name | Why |
| --- | --- |
| `linux-wallpaper-engine` command (deb, rpm, Nix), and `/opt/wallpaperx/linux-wallpaper-engine` (AUR) | An existing autostart entry runs it at the first login after the update, before the app has replaced that entry. Keybindings and scripts run it too |
| `linux-wallpaper-engine-x86_64.AppImage` on each release | Existing download links |
| `conflicts`/`replaces`/`provides` in the packages | How the new package replaces the old one |

To remove it all, delete `old-name.ts`, `distro/old-command.sh`, `distro/old-folder.sh` and what refers to them. Keep `renamed_data_folder` out of the imports then too.

## Consequences

- An AppImage keeps the file name the user gave it. Renaming it would break launchers that point at it.
- A launcher pinned to a GNOME dock from the `.deb` or `.rpm` has to be pinned again: the desktop entry is now `wallpaperx.desktop`, and GNOME has no way to say that one replaces another.
- Going back to 0.4 starts with empty settings, unless `wallpaperx` is renamed back by hand.
