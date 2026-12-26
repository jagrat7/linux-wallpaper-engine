
## Overview

[![GitHub Downloads](https://img.shields.io/github/downloads/jagrat7/linux-wallpaper-engine/total?style=for-the-badge&logo=linux&logoColor=white&label=Downloads)](https://github.com/jagrat7/linux-wallpaper-engine/releases) [![GitHub Release](https://img.shields.io/github/v/release/jagrat7/linux-wallpaper-engine?style=for-the-badge&logo=githubactions&logoColor=white)](https://github.com/jagrat7/linux-wallpaper-engine/releases/latest) [![GitHub Stars](https://img.shields.io/github/stars/jagrat7/linux-wallpaper-engine?style=for-the-badge&logo=starship&logoColor=white)](https://github.com/jagrat7/linux-wallpaper-engine/stargazers)

This app aims to be a fully functional linux implementation of [Wallpaper Engine](https://store.steampowered.com/app/431960/Wallpaper_Engine/), which offers the best dynamic wallpapers. It uses [our fork](https://github.com/jagrat7/wallpaperengine) of [linux-wallpaperengine](https://github.com/Almamu/linux-wallpaperengine) to apply the wallpapers and [steamworks.js](https://github.com/ceifa/steamworks.js) to interact with the Steam Workshop.

![Overview](preview.gif)

---

### 📑 Table of Contents

- [Installation](#-installation)
- [Features](#-features)
- [Future Features](#-future-features)
- [Contributing & Feedback](#-contributing--feedback)

---
## 📦 Installation

### 1. Wallpaper Engine (Steam)

You need to own and install [Wallpaper Engine](https://store.steampowered.com/app/431960/Wallpaper_Engine/) on Steam. Open Wallpaper Engine via Steam so the wallpapers are downloaded to your system.
> [!NOTE]
> If you use Arch btw, you can install the app with the command below and skip step 3. It installs a prebuilt build of this app, which downloads linux-wallpaperengine itself (step 2).
>
> ```bash
> yay -S wallpaperx-bin
> ```
>
> Coming from `linux-wallpaper-engine-ux`? Run the same command and answer `y` when it asks to remove the old package.

### 2. Install linux-wallpaperengine

The app draws wallpapers with its own build of linux-wallpaperengine, from [our fork](https://github.com/jagrat7/wallpaperengine). Upstream [Almamu/linux-wallpaperengine](https://github.com/Almamu/linux-wallpaperengine) lacks what the wallpaper maker needs, such as off-screen previews (`--headless`, `--frame-stream`), camera shake and zoom fixes.

You don't need to build it. When the app needs it, it offers **Install** (in Settings, or when you apply a wallpaper). Install downloads the fork's latest release, checks it against its published SHA-256, and unpacks it into the app's own folder, `~/.config/Linux Wallpaper Engine/backends/linux-wallpaperengine/`. It asks for no password and uses no package manager. The app then runs that build ahead of any `linux-wallpaperengine` on your PATH.

Each app release names the fork release it was shipped with. After an app update, a renderer older than that release shows **Update**, which downloads the fork's latest release. A build of upstream or another fork shows **Update** too, since it lacks `--headless` and `--frame-stream`.

The release is built for x86_64 with its libraries bundled, and needs glibc 2.39 or newer: Arch, Fedora 40 or newer, Ubuntu 24.04 or newer, Debian 13. Wayland works with compositors that support wlr-layer-shell-unstable, while X11 requires XRandr and `--screen-root <screen_name>` (as shown in `xrandr`) and currently does not work if a compositor or desktop environment (e.g. GNOME, KDE, Nautilus) is drawing the background. On NixOS, the flake's package (step 3) brings it.

To install it by hand instead, download `linux-wallpaperengine-<version>-linux-x86_64.tar.gz` from the [fork's releases](https://github.com/jagrat7/wallpaperengine/releases/latest), unpack it and put it on your PATH:

```bash
mkdir -p ~/.local/lib/linux-wallpaperengine ~/.local/bin
tar -xzf linux-wallpaperengine-*-linux-x86_64.tar.gz -C ~/.local/lib/linux-wallpaperengine --strip-components=1
ln -s ~/.local/lib/linux-wallpaperengine/linux-wallpaperengine ~/.local/bin/linux-wallpaperengine
linux-wallpaperengine --help
```

Test if it is working on your system by applying a wallpaper with the cli. For example (you will need to find your own path to the wallpaper file and the screen name):

```bash
linux-wallpaperengine --screen-root DP-2 --bg /home/$USER/.local/share/Steam/steamapps/workshop/content/431960/<wallpaper_id>
```



### 3. Linux Wallpaper Engine UI

Grab the latest package from [GitHub Releases](https://github.com/jagrat7/linux-wallpaper-engine/releases) for your distro.

> **Coming from the Flatpak?** It isn't built anymore. Its settings stay in its sandbox, so before you first open the new install, copy them to where other installs look. This leaves an existing profile alone:
>
> ```bash
> dest="${XDG_CONFIG_HOME:-$HOME/.config}/Linux Wallpaper Engine"
> if [ -e "$dest" ]; then echo "Already exists, not overwriting: $dest"
> else mkdir -p "$(dirname "$dest")" && cp -r ~/.var/app/com.github.jagrat7.LinuxWallpaperEngine/config/"Linux Wallpaper Engine" "$dest"
> fi
> ```

#### Debian / Ubuntu (.deb)

```bash
sudo apt install ./linux-wallpaper-engine_<version>_amd64.deb
```

#### Fedora / RHEL (.rpm)

```bash
sudo dnf install ./linux-wallpaper-engine-<version>-x86_64.rpm
```

#### AppImage (any distro)

```bash
curl -LO https://github.com/jagrat7/linux-wallpaper-engine/releases/latest/download/linux-wallpaper-engine-x86_64.AppImage
chmod +x linux-wallpaper-engine-x86_64.AppImage
./linux-wallpaper-engine-x86_64.AppImage
```

Ubuntu 22.04 and later don't ship the FUSE 2 library AppImages need: install it with `sudo apt install libfuse2t64` (`libfuse2` on 22.04).

#### ZIP (Portable)

```bash
# Extract the archive (use your preferred tool: unzip, 7z, etc.)
unzip linux-wallpaper-engine-<version>-x64.zip -d linux-wallpaper-engine
cd linux-wallpaper-engine
./linux-wallpaper-engine
```

Recommended OS-specific installations:

#### Arch Linux (AUR)

```bash
yay -S wallpaperx-bin
```

This installs the prebuilt release, so nothing is compiled except the backend. Launch it as **wallpaperX** from your app launcher, or run `wallpaperx`. The old `linux-wallpaper-engine-ux` package is no longer maintained; the command above replaces it.

#### Nix / NixOS (Flakes)

Run the app without installing (flakes must be enabled):

```bash
nix run github:jagrat7/linux-wallpaper-engine
```

On NixOS, add the flake as an input:

```nix
# flake.nix
{
  inputs = {
    linux-wallpaper-engine.url = "github:jagrat7/linux-wallpaper-engine";
    # ...
  }
  # your system outputs...
}
```

Then simply consume the package:

```nix
# in a NixOS system module...
{ inputs, pkgs, ... }:
{
  environment.systemPackages = [
    inputs.linux-wallpaper-engine.packages.${pkgs.stdenv.hostPlatform.system}.default
    # ...
  ];
}
# or in a home-manager module...
{ inputs, pkgs, ... }:
{
  home.packages = [
    inputs.linux-wallpaper-engine.packages.${pkgs.stdenv.hostPlatform.system}.default
    # ...
  ];
}
```



## ✨ Features

- **Wallpaper Gallery** — Browse all your Steam Workshop wallpapers in a responsive, animated grid with thumbnails. You can add filters and sorts to make it easier to find the wallpapers you want.
  - **Per-wallpaper Settings** — Save settings for each wallpaper individually.
  - **Filtering, Sorting, and Searching**

![Wallpaper Gallery](grid.png)


- **Steam Workshop Integration (NEW!)** — Browse and subscribe to new wallpapers from the Steam Workshop.

![Workshop Discover](workshop.png)


<br />

- **Playlists** — You can create and apply playlists to group wallpapers together and apply them to your monitors. Mix Wallpaper Engine wallpapers and images, and step to the next or previous one from the status bar or the tray.

![Playlist Support](playlists.png)

- **Playlists that follow your desktop theme** — Press **Add desktop theme** in the playlist editor to play the wallpapers of whichever theme your desktop has, along with your own. When you switch theme, the playlist switches with it. You can also keep a wallpaper for dark themes, light themes or one theme only.
  - **Omarchy** works as it is.
  - **Any other setup:** tell the app where your themes are in `~/.config/wallpaperx/theme.json`. `name` is a file whose first line is the current theme's name, and `{name}` stands for a theme's name in the folders its wallpapers are in:

    ```json
    {
      "name": { "file": "~/.config/my-themes/current" },
      "wallpapers": ["~/.config/my-themes/{name}/wallpapers"]
    }
    ```

    A script can also write the theme out in full each time it switches: `{ "name": "dawn", "wallpapers": ["~/walls/dawn"] }`. **Settings → Providers → Desktop themes** says if something is wrong with the file.
  - Without named themes, dark and light still work: they come from your desktop's color scheme.

<br />

- **Compatibility/Errors tracking** — You can manually tag the wallpapers as compatible or not from the settings or run the compatibility scanner to bulk-tag them, it's not 100% accurate but it will get you close. You can filter out wallpapers with errors or compatibility issues so you don't see them in the gallery.

![Compatibility Tag](comp-tag.png)
![Compatibility Scanner](comp-scan.png)

  - Wouldn't be a linux experience without it not working on your system. Enter **debug mode** when applying a wallpaper to see what's happening:
![Debug Mode](debug-mode.png)
<br />

- **Multi-Monitor Support** — Detect all connected displays, apply different wallpapers per screen, and view your monitor layout at a glance
![Multi-Monitor Support](displays.png)

<br />

- **Theming** — Choose from Light, Dark, Steam, Hard Light, or System themes
![Theming](dark.png)
![Theming](steam.png)
![Theming](light-mode.png)

<br />

- **Settings** — Comprehensive options to tailor the application to your needs:
  
![Settings](settings.png)

- **Single instance and start page** — Launching the app again brings the running window forward, even from the tray. `wallpaperx --page workshop` opens it on a page (`installed`, `workshop`, `playlists`, `displays` or `settings`), on a fresh start or in the running window.

## 🔮 Future Features

- A single installation for both the backend and the UI.
- Make per-wallpaper settings dynamic.


## 🤝 Contributing & Feedback

Contributions and feedback are welcome! Checkout [Discussions](https://github.com/jagrat7/linux-wallpaper-engine/discussions) to vote on features, share ideas, or ask questions. You can also open an [issue](https://github.com/jagrat7/linux-wallpaper-engine/issues) or submit a pull request. See [CONTRIBUTING.md](../.github/CONTRIBUTING.md) for more info.

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=jagrat7/linux-wallpaper-engine&type=date&theme=dark&legend=top-left" />
  <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=jagrat7/linux-wallpaper-engine&type=date&legend=top-left" />
  <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=jagrat7/linux-wallpaper-engine&type=date&legend=top-left" />
</picture>
