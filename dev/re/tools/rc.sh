#!/bin/bash
# Runs Wallpaper Engine's resourcecompiler64.exe from a private copy, under Proton's Wine,
# in its own prefix (never the game's prefix, never the install directory).
# Usage: rc.sh <resourcecompiler arguments>     e.g. rc.sh -tex -i in.png -o out.tex
# Paths are relative to the current directory; Windows-style absolute paths also work (Z:\...).
# For -tex the input must be a bare file name or sit under a folder named "materials":
# any other path with folders makes the compiler loop forever (docs/re/native.md).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=${WE_RE_OUT:-$here/../out}
we=${WE_INSTALL:-$HOME/.local/share/Steam/steamapps/common/wallpaper_engine}
wine=${WE_WINE:-$HOME/.local/share/Steam/steamapps/common/Proton - Experimental/files/bin/wine}
mkdir -p "$out/rc" "$out/wineprefix"
for file in resourcecompiler64.exe FreeImage64.dll assimp-vc143-mt64.dll; do
  [ -e "$out/rc/$file" ] || cp "$we/bin/$file" "$out/rc/$file"
done
export WINEPREFIX="$out/wineprefix" WINEDEBUG=${WE_WINEDEBUG:--all} WINEDLLOVERRIDES="mscoree,mshtml="
exec "$wine" "$out/rc/resourcecompiler64.exe" "$@"
