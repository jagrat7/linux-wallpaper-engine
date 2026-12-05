#!/bin/bash
# Usage: query.sh <program: wallpaper64|resourcecompiler64|wallpaperui|resourceutil64> <query> [query...]
# Runs WeQuery.java against an already analyzed Ghidra project (see docs/re/native.md).
# Queries: str:<text> wstr:<text> fn:<addr> callers:<addr> callees:<addr> refs:<addr>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
project_dir=${WE_GHIDRA_PROJECTS:-/var/tmp/we-re-ghidra}
out_dir=${WE_RE_OUT:-$here/../../out}/decomp/$1
program=$1
shift
case $program in
  wallpaper64|resourcecompiler64|wallpaperui) file=$program.exe ;;
  *) file=$program.dll ;;
esac
export JAVA_HOME=${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk}
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Duser.home=${WE_RE_OUT:-$here/../../out}/java-home"
"${GHIDRA_INSTALL_DIR:-/opt/ghidra}/support/analyzeHeadless" "$project_dir" "$program" \
  -process "$file" -noanalysis -readOnly -scriptPath "$here" \
  -postScript WeQuery.java "$out_dir" "$@" 2>&1 | grep -E 'WeQuery.java>|ERROR' | sed 's/^INFO  WeQuery.java> //; s/ (GhidraScript) *$//'
