#!/usr/bin/env bash
# Bundles the harness and the runners with esbuild, then runs the harness.
#   ./run.sh                      every candidate, every case
#   ./run.sh xstate --case controls
set -euo pipefail
cd "$(dirname "$0")"
ROOT=../../..
rm -rf .build && mkdir -p .build
for entry in harness xstate/runner workflow/runner fibers/runner xstate/naive-restore; do
  [ -f "$entry.ts" ] || continue
  "$ROOT/node_modules/.bin/esbuild" "$entry.ts" --bundle --platform=node --format=esm \
    --packages=external --log-level=warning --outfile=".build/${entry//\//-}.mjs"
done
exec node --no-warnings .build/harness.mjs "$@"
