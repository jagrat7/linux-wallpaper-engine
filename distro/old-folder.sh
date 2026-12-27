#!/bin/sh
# The .rpm from before the app was wallpaperX does not own its folders, so removing it leaves them
# empty. Runs once that package is gone. Remove it with old-command.sh in 0.7 (ADR 0018).
if [ -d '/opt/Linux Wallpaper Engine' ]; then
  find '/opt/Linux Wallpaper Engine' -type d -empty -delete
fi
