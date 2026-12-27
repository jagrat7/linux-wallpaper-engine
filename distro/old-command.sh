#!/bin/sh
# The command's name before the app was wallpaperX, which keybindings, scripts and autostart
# entries still run. Packages install it as linux-wallpaper-engine. Remove it in 0.7 (ADR 0018).
echo 'linux-wallpaper-engine is now called wallpaperx. This name goes away in wallpaperX 0.7.' >&2
exec wallpaperx "$@"
