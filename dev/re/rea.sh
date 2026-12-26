#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
export GHIDRA_INSTALL_DIR=${GHIDRA_INSTALL_DIR:-$here/out/ghidra12.2/ghidra_12.2_PUBLIC}
export JAVA_HOME=${JAVA_HOME:-$here/out/jdk25/current}
export XDG_CONFIG_HOME=$here/out/config XDG_CACHE_HOME=$here/out/cache
export REA_GHIDRA_CHECKPOINT_DIR=$here/out/checkpoints
mkdir -p "$here/out/java-home"
export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Duser.home=$here/out/java-home"
node_dir=${WE_RE_NODE_DIR:-$HOME/.local/share/mise/installs/node/26.14.0/bin}
export PATH=$node_dir:$PATH
exec "$node_dir/node" "$here/out/rea/node_modules/.bin/rea" "$@"
