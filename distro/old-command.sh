#!/bin/sh
# The command's name before the app was wallpaperX, which keybindings, scripts and autostart
# entries still run. Packages install it as linux-wallpaper-engine. Temporary, see ADR 0018.
echo 'linux-wallpaper-engine is now called wallpaperx. The old name will stop working in a later version.' >&2
exec wallpaperx "$@"
