#!/bin/bash
# Usage: query.sh <program: wallpaper64|resourcecompiler64|wallpaperui|resourceutil64> <query> [query...]
# Runs WeQuery.java against an already analyzed Ghidra project (see docs/re/native.md).
# Queries: str:<text> wstr:<text> fn:<addr> callers:<addr> callees:<addr> refs:<addr>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
project_dir=${WE_GHIDRA_PROJECTS:-/var/tmp/we-re-ghidra}
out_root=${WE_RE_OUT:-$here/../../out}
out_dir=$out_root/decomp/$1
program=$1
shift
case $program in
  wallpaper64|resourcecompiler64|wallpaperui) file=$program.exe ;;
  *) file=$program.dll ;;
esac
export JAVA_HOME=${JAVA_HOME:-$out_root/jdk25/current}
export GHIDRA_INSTALL_DIR=${GHIDRA_INSTALL_DIR:-$out_root/ghidra12.2/ghidra_12.2_PUBLIC}
export PATH=$JAVA_HOME/bin:$PATH
mkdir -p "$out_root/java-home"
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Duser.home=$out_root/java-home"
"$GHIDRA_INSTALL_DIR/support/analyzeHeadless" "$project_dir" "$program" \
  -process "$file" -noanalysis -readOnly -scriptPath "$here" \
  -postScript WeQuery.java "$out_dir" "$@" 2>&1 | grep -E 'WeQuery.java>|ERROR' | sed 's/^INFO  WeQuery.java> //; s/ (GhidraScript) *$//'
