#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$here/../out
source_dir=$out/fork-portghost
build_dir=$out/fork-portghost-build
renderer_commit=b7e2297601d8a81a12615822e2011410d3bff164
glm_commit=0af55ccecd98d4e5a8d1fad7de25ba429d60e863
patch_file=$here/../patches/portghost-puppet-parser.patch
case ${1:-} in
  setup)
    mkdir -p "$out"
    if [ ! -d "$source_dir/.git" ]; then
      git clone --filter=blob:none --no-checkout https://github.com/portghost-dev/linux-wallpaperengine.git "$source_dir"
      git -C "$source_dir" checkout --detach "$renderer_commit"
    fi
    if [ ! -d "$out/glm/.git" ]; then
      git clone --depth 1 --branch 1.0.1 https://github.com/g-truc/glm.git "$out/glm"
    fi
    test "$(git -C "$source_dir" rev-parse HEAD)" = "$renderer_commit"
    test "$(git -C "$out/glm" rev-parse HEAD)" = "$glm_commit"
    ;;
  patch)
    test "$(git -C "$source_dir" rev-parse HEAD)" = "$renderer_commit"
    if git -C "$source_dir" apply --check "$patch_file" 2>/dev/null; then
      git -C "$source_dir" apply "$patch_file"
    elif git -C "$source_dir" apply --reverse --check "$patch_file" 2>/dev/null; then
      :
    elif git -C "$source_dir" apply --reverse --check "$here/../patches/portghost-named-bones.patch" 2>/dev/null; then
      git -C "$source_dir" apply --reverse "$here/../patches/portghost-named-bones.patch"
      if ! git -C "$source_dir" apply --check "$patch_file"; then
        git -C "$source_dir" apply "$here/../patches/portghost-named-bones.patch"
        exit 1
      fi
      git -C "$source_dir" apply "$patch_file"
    else
      echo 'Renderer checkout has changes that do not match either supported patch state.' >&2
      exit 1
    fi
    ;;
  build)
    export CPLUS_INCLUDE_PATH="$out/glm${CPLUS_INCLUDE_PATH:+:$CPLUS_INCLUDE_PATH}"
    cmake -S "$source_dir" -B "$build_dir" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF
    cmake --build "$build_dir" --target linux-wallpaperengine --parallel "${WE_RE_BUILD_JOBS:-2}"
    ;;
  probe)
    shift
    g++ -std=c++20 -O2 -I "$out/glm" -I "$source_dir/src" -I "$source_dir/src/External/json/include" \
      "$here/puppet_renderer_probe.cpp" \
      "$source_dir/src/WallpaperEngine/Render/Objects/PuppetModel.cpp" \
      "$source_dir/src/WallpaperEngine/Logging/Log.cpp" -o "$out/puppet-renderer-probe"
    exec "$out/puppet-renderer-probe" "$@"
    ;;
  *)
    echo 'Usage: renderer-fork.sh setup|patch|build|probe [model.mdl ...]' >&2
    exit 2
    ;;
esac
