#!/usr/bin/env bash
# Installs a release package in a clean distro container, checks its desktop
# integration, launches it as a normal user under Xvfb, and drives it with
# smoke-app.mjs. No GPU: this proves the package installs, and that the app and
# the engine in it start, not that wallpapers render.
#   1. install the package; the desktop entry's Exec= and Icon= resolve
#   2. a plain launch, with Chromium's sandbox on, loads the UI
#   3. the autostart entry the app writes starts the installed app
#   4. the core e2e suite (e2e/, docs/testing.md) runs against the installed app,
#      with the fake backend and monitors of test/helpers
#
# Usage: distro-smoke.sh <debian|fedora|arch|appimage> <release dir> <output dir>
#   debian    the .deb on Debian 12
#   fedora    the .rpm on Fedora 42
#   arch      the AUR PKGBUILD (distro/aur), built from the release .zip
#   appimage  the .AppImage on Debian 12, the oldest glibc of the three
# Needs docker, node, `dev/verify/lwe setup` (playwright-core), and `bun install`
# (the e2e runner in node_modules). The e2e results land in <output dir>/e2e.
set -euo pipefail

usage() {
  echo "usage: $0 <debian|fedora|arch|appimage> <release dir> <output dir>" >&2
  exit 2
}

distro="${1:-}"
release_dir="${2:-}"
out_dir="${3:-}"
case "$distro" in
  debian | appimage) image=debian:12 ;;
  fedora) image=fedora:42 ;;
  arch) image=archlinux:base-devel ;;
  *) usage ;;
esac
[[ -d "$release_dir" && -n "$out_dir" ]] || usage

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
release_dir="$(realpath "$release_dir")"
mkdir -p "$out_dir"
out_dir="$(realpath "$out_dir")"
version="$(node -p "require('$repo/package.json').version")"
port="${SMOKE_CDP_PORT:-9444}"
name="lwe-smoke-$distro-$$"
# The host's Node runs the e2e runner: Debian 12's own is too old
node_home="$(dirname "$(dirname "$(node -p process.execPath)")")"
[[ -f "$repo/node_modules/e2e/dist/cli/bin.js" ]] || {
  echo "node_modules/e2e is missing: run bun install first" >&2
  exit 2
}

container_ok=0
cleanup() {
  if ((container_ok)); then
    docker exec "$name" bash -c 'cat /home/tester/app.log' >"$out_dir/app.log" 2>/dev/null || true
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

log() { printf '\n== %s\n' "$*"; }
# Run as root, or as the unprivileged desktop user the app is launched as.
in_root() { docker exec "$name" bash -euo pipefail -c "$1"; }
in_user() { docker exec -u tester -e HOME=/home/tester "$name" bash -euo pipefail -c "$1"; }

# The first word of a desktop entry's Exec= value, honoring "quoted paths with spaces".
# Defined once and run inside the container.
exec_command='exec_command() { local v="$1"; if [[ "$v" == \"* ]]; then v="${v#\"}"; printf "%s" "${v%%\"*}"; else printf "%s" "${v%% *}"; fi; }'

log "$distro: starting $image"
# --network host: smoke-app.mjs on the host reaches the app's CDP port on 127.0.0.1.
# Unconfined seccomp/AppArmor lets Chromium create the user namespaces its sandbox
# needs, as it can on a desktop; Docker's defaults block them.
docker run -d --name "$name" --network host --shm-size=1g \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
  -v "$release_dir:/release:ro" -v "$repo/distro/aur:/aur:ro" -v "$repo/LICENSE:/LICENSE:ro" \
  -v "$repo:/repo" -v "$node_home:/opt/node:ro" \
  "$image" sleep infinity >/dev/null
container_ok=1

log "$distro: installing"
# Besides the package: Xvfb, procps (pkill, which the app stops backends with) and the
# libraries the host's Node links against (libatomic, libstdc++) for the e2e runner.
# Arch's base has procps-ng, and gcc-libs holds both libraries.
case "$distro" in
  debian)
    in_root 'apt-get update -qq
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq /release/*.deb xvfb xauth procps libatomic1 libstdc++6 >/dev/null'
    pkg_files='dpkg -L linux-wallpaper-engine'
    ;;
  fedora)
    in_root 'dnf install -y -q /release/*.rpm xorg-x11-server-Xvfb xorg-x11-xauth procps-ng shadow-utils \
      libatomic libstdc++ >/dev/null'
    pkg_files='rpm -ql linux-wallpaper-engine'
    ;;
  arch)
    # Builds the AUR PKGBUILD from this run's zip instead of the published release.
    # pacman installs the package's declared dependencies itself, so a missing one
    # fails here.
    # pkgver can't hold a hyphen, so a pre-release like 0.5.0-beta.1 becomes 0.5.0_beta.1.
    pkgver="${version//-/_}"
    in_root "pacman -Syu --noconfirm --needed -q xorg-server-xvfb xorg-xauth procps-ng gcc-libs >/dev/null
      useradd -m builder
      install -d -o builder /home/builder/pkg
      cd /home/builder/pkg
      cp /aur/wallpaperx-bin/PKGBUILD .
      sed -i 's/^pkgver=.*/pkgver=$pkgver/' PKGBUILD
      cp /release/*-x64.zip wallpaperx-bin-$pkgver.zip
      cp /LICENSE LICENSE-$pkgver
      chown -R builder /home/builder/pkg
      sudo -u builder makepkg -d --skipchecksums --noconfirm >/dev/null
      pacman -U --noconfirm wallpaperx-bin-*.pkg.tar.zst >/dev/null"
    pkg_files="pacman -Qlq wallpaperx-bin"
    ;;
  appimage)
    # The libraries the .deb depends on; the AppImage bundles everything else.
    # Containers have no FUSE, so the AppImage extracts itself and runs instead of mounting.
    in_root 'apt-get update -qq
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq xvfb xauth procps libatomic1 libstdc++6 libgtk-3-0 libnotify4 \
        libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0 libasound2 libgbm1 >/dev/null'
    ;;
esac
# The host's UID, so the e2e run can write its results into the mounted repo. An
# image that already has a user with that UID (Arch's builder) shares it (-o).
uid="$(id -u)"
if ((uid == 0)); then in_root 'useradd -m tester'; else in_root "useradd -m -o -u $uid tester"; fi

if [[ "$distro" == appimage ]]; then
  launch='~/Applications/app.AppImage'
  in_user 'mkdir -p ~/Applications && cp /release/*.AppImage ~/Applications/app.AppImage
    chmod +x ~/Applications/app.AppImage'
  launch_env='APPIMAGE_EXTRACT_AND_RUN=1'
else
  log "$distro: checking the installed desktop entry"
  # The launcher must start something that exists, with an icon the desktop can find.
  launch="$(in_root "$exec_command
    entry=\$($pkg_files | grep -m1 '^/usr/share/applications/.*\.desktop\$')
    echo \"desktop entry: \$entry\" >&2
    cmd=\$(exec_command \"\$(sed -n 's/^Exec=//p' \"\$entry\" | head -1)\")
    icon=\$(sed -n 's/^Icon=//p' \"\$entry\" | head -1)
    if [[ \"\$cmd\" == /* ]]; then test -x \"\$cmd\"; else command -v \"\$cmd\" >/dev/null; fi ||
      { echo \"Exec=\$cmd is not runnable\" >&2; exit 1; }
    if [[ \"\$icon\" == /* ]]; then test -f \"\$icon\"
    else find /usr/share/icons /usr/share/pixmaps -name \"\$icon.*\" 2>/dev/null | grep -q .
    fi || { echo \"Icon=\$icon not found\" >&2; exit 1; }
    echo \"Exec=\$cmd and Icon=\$icon resolve\" >&2
    printf '%q' \"\$cmd\"
  ")"
  launch_env=''
fi

log "$distro: launching $launch as an unprivileged user"
# A display number of our own: with --network host, X's abstract sockets are shared
# between containers, so parallel runs on one machine would collide on :99.
in_user "cd ~ && $launch_env setsid nohup xvfb-run -n $port -s '-screen 0 1280x800x24' \
  $launch --remote-debugging-port=$port >app.log 2>&1 </dev/null &"

node "$repo/scripts/ci/smoke-app.mjs" "$port" "$out_dir"

# Debian 12 is older than the engine supports, so only the other two run it
if [[ "$distro" == fedora || "$distro" == arch ]]; then
  log "$distro: starting the engine that ships with the app"
  in_user "engine=\"\$($pkg_files | grep '/resources/engine/lovely\$')\"
    cd \"\$(dirname \"\$engine\")\"
    [[ \"\$(./lovely --version)\" == '$(node -p "require('$repo/engine.json').version")' ]]
    missing=\"\$(find . -type f \\( -name '*.so*' -o -perm -u+x \\) -exec ldd {} + 2>/dev/null | grep 'not found' | sort -u || true)\"
    [[ -z \"\$missing\" ]] || { echo \"the engine needs libraries the package does not bring: \$missing\" >&2; exit 1; }"
fi

log "$distro: checking that Chromium's sandbox is on"
# With the sandbox on, the renderers (forked from the sandboxed zygote, whose
# command line they keep) run in a PID namespace of their own under a seccomp-bpf
# filter. With --no-sandbox every process shares the main one's namespace and none
# is filtered. /proc/<pid>/status stays readable for processes Chromium makes non-dumpable.
in_user '
  sandboxed="" mains=() pids=()
  nspid() { awk "/^NSpid:/ { print NF - 1 }" "/proc/$1/status" 2>/dev/null; }
  seccomp() { awk "/^Seccomp:/ { print \$2 }" "/proc/$1/status" 2>/dev/null; }
  # Whether process $1 is process $2 or one of its descendants
  descends() {
    local pid=$1
    while ((pid > 1)); do
      ((pid == $2)) && return 0
      pid=$(awk "/^PPid:/ { print \$2 }" "/proc/$pid/status" 2>/dev/null) || return 1
      [[ -n "$pid" ]] || return 1
    done
    return 1
  }
  for dir in /proc/[0-9]*; do
    # The main process is known by its exe link: its argv0 is the name it was started
    # by, such as the /usr/bin/wallpaperx symlink on Arch. The others, the sandboxed
    # ones included, start from the binary path, and their exe link is not readable
    argv0=$(tr "\0" "\n" 2>/dev/null <"$dir/cmdline" | head -1) || continue
    exe=$(readlink "$dir/exe" 2>/dev/null) || exe=""
    [[ "${argv0##*/}" == linux-wallpaper-engine || "${exe##*/}" == linux-wallpaper-engine ]] || continue
    pids+=("${dir#/proc/}")
    grep -qz -- "^--type=" "$dir/cmdline" 2>/dev/null || mains+=("${dir#/proc/}")
  done
  ((${#mains[@]} == 1)) || { echo "expected one running app, found ${#mains[@]}: ${mains[*]}" >&2; exit 1; }
  main=${mains[0]}
  echo "main $main: $(tr "\0" " " <"/proc/$main/cmdline")"
  for pid in "${pids[@]}"; do
    descends "$pid" "$main" || continue
    depth=$(nspid "$pid") filter=$(seccomp "$pid")
    [[ -n "$depth" ]] || continue
    echo "$pid: PID namespace depth $depth, seccomp $filter"
    if ((depth > $(nspid "$main"))) && [[ "$filter" == 2 ]]; then sandboxed=$pid; fi
  done
  if grep -qzx -- --no-sandbox "/proc/$main/cmdline"; then
    echo "the app was started with --no-sandbox" >&2; exit 1
  fi
  [[ -n "$sandboxed" ]] || {
    echo "no process of the app runs in a PID namespace of its own under seccomp-bpf: the sandbox is off" >&2
    exit 1
  }
  echo "process $sandboxed is sandboxed"
' | tee "$out_dir/sandbox.txt"

log "$distro: checking the autostart entry the app wrote"
in_user "$exec_command"'
  entry=$(ls ~/.config/autostart/*.desktop)
  cat "$entry"
  cmd=$(exec_command "$(sed -n "s/^Exec=//p" "$entry")")
  if [[ "$cmd" == /* ]]; then test -x "$cmd"; else command -v "$cmd" >/dev/null; fi ||
    { echo "autostart Exec does not point at a runnable file: $cmd" >&2; exit 1; }
  # An AppImage runs from a temporary mount; autostart must point at the .AppImage file
  if [[ '"$distro"' == appimage && "$cmd" != "$HOME/Applications/app.AppImage" ]]; then
    echo "autostart should start the .AppImage file, not $cmd" >&2; exit 1
  fi
  echo "autostart Exec resolves to $cmd"
' | tee "$out_dir/autostart.txt"

in_root 'pkill -u tester || true'

# The installed app's own binary: a symlink or Exec= name resolved to the file
if [[ "$distro" == appimage ]]; then
  # Extracted, not run through AppRun or with APPIMAGE set, so the updater stays off
  in_user 'cd ~ && ~/Applications/app.AppImage --appimage-extract >/dev/null'
  exe=/home/tester/squashfs-root/linux-wallpaper-engine
else
  exe="$(in_root "readlink -f \"\$(command -v $launch)\"")"
fi

in_user '/opt/node/bin/node --version >/dev/null' ||
  { echo "the host's Node does not run in the $image container" >&2; exit 1; }

log "$distro: running the e2e suite against $exe"
# The runner's output folder is fresh, so a rerun never reports old results
rm -rf "$repo/.e2e/$distro"
e2e_status=0
in_user "cd /repo && CI=1 E2E_TELEMETRY_DISABLED=1 LWE_E2E_EXECUTABLE=$(printf '%q' "$exe") \
  LWE_E2E_OUTPUT=.e2e/$distro \
  xvfb-run -n $((port + 1)) -s '-screen 0 1280x800x24' \
  /opt/node/bin/node node_modules/e2e/dist/cli/bin.js run" || e2e_status=$?
rm -rf "$out_dir/e2e"
cp -r "$repo/.e2e/$distro" "$out_dir/e2e" 2>/dev/null || true
if ((e2e_status != 0)); then
  echo "$distro: the e2e suite failed (exit $e2e_status); results in $out_dir/e2e" >&2
  exit "$e2e_status"
fi

log "$distro: passed"
