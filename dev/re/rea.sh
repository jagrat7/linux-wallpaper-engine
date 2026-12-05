#!/bin/bash
export GHIDRA_INSTALL_DIR=/opt/ghidra JAVA_HOME=/usr/lib/jvm/java-21-openjdk
N=$HOME/.local/share/mise/installs/node/26.14.0/bin
export PATH=$N:$PATH
exec $N/node $HOME/.cache/rea-agents/node_modules/.bin/rea "$@"
