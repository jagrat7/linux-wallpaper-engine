#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../out
source_dir=$here/../renderer
build_dir=$out/renderer-build
# The fork's commit that adds puppet parsing, used as the probe baseline
parser_commit=acd27551a7e51d4fc73cd1fce478a10813641e01
glm_commit=0af55ccecd98d4e5a8d1fad7de25ba429d60e863
case ${1:-} in
  setup)
    mkdir -p "$out"
    git -C "$here/../../.." submodule update --init dev/re/renderer
    if [ ! -d "$out/glm/.git" ]; then
      git clone --depth 1 --branch 1.0.1 https://github.com/g-truc/glm.git "$out/glm"
    fi
    test "$(git -C "$out/glm" rev-parse HEAD)" = "$glm_commit"
    ;;
  build)
    export CPLUS_INCLUDE_PATH="$out/glm${CPLUS_INCLUDE_PATH:+:$CPLUS_INCLUDE_PATH}"
    cmake -S "$source_dir" -B "$build_dir" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF
    cmake --build "$build_dir" --target linux-wallpaperengine --parallel "${WE_RE_BUILD_JOBS:-2}"
    ;;
  probe|probe-baseline)
    mode=$1
    shift
    parser_dir=$source_dir
    probe_binary=$out/puppet-renderer-probe
    probe_flags=()
    if [ "$mode" = probe-baseline ]; then
      parser_dir=$out/puppet-parser-baseline
      mkdir -p "$parser_dir/src/WallpaperEngine/Render/Objects"
      for name in PuppetModel.cpp PuppetModel.h; do
        git -C "$source_dir" show "$parser_commit:src/WallpaperEngine/Render/Objects/$name" > "$parser_dir/src/WallpaperEngine/Render/Objects/$name"
      done
      probe_binary=$out/puppet-renderer-probe-baseline
      probe_flags=(-DWE_RE_BASELINE)
    fi
    g++ -std=c++20 -O2 "${probe_flags[@]}" -I "$out/glm" -I "$parser_dir/src" -I "$source_dir/src" -I "$source_dir/src/External/json/include" \
      "$here/puppet_renderer_probe.cpp" \
      "$parser_dir/src/WallpaperEngine/Render/Objects/PuppetModel.cpp" \
      "$source_dir/src/WallpaperEngine/Logging/Log.cpp" -o "$probe_binary"
    exec "$probe_binary" "$@"
    ;;
  *)
    echo 'Usage: renderer-fork.sh setup|build|probe|probe-baseline [model.mdl ...]' >&2
    exit 2
    ;;
esac
