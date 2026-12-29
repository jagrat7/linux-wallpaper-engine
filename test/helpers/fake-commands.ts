import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WALLPAPER_ENGINE_BACKEND, type Backend } from '@wallpaperx/contracts/provider'

// Fake host programs for tests: a `linux-wallpaperengine` that stays alive, display
// tools, the desktop portal and package managers. Each one is a bash script in a
// test environment's own bin folder, put first on PATH, so the app runs its real
// code against them. Every fake exports the environment's run marker
// (`LWE_TEST_RUN=<uuid>`), so cleanup kills only what this run started, never
// another test file's fakes and never a real backend on this machine.

/** The environment variable every fake process of a run carries. */
export const RUN_MARKER_VAR = 'LWE_TEST_RUN'

/** Where a run's fakes live and record what they were asked. */
export interface FakeBin {
  runId: string
  binDir: string
  logDir: string
}

const FAKE_DAEMON = fileURLToPath(new URL('./fake-engine-daemon.mjs', import.meta.url))

// Ends each call in a `<name>.calls` log, after its NUL-terminated arguments
const CALL_END = '\x1e'

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

const writeScript = (bin: FakeBin, name: string, body: string) => {
  const file = path.join(bin.binDir, name)
  fs.writeFileSync(
    file,
    `#!/usr/bin/env bash\nexport ${RUN_MARKER_VAR}=${quote(bin.runId)}\n` +
      `printf '%s\\0' "$@" $'\\x1e' >> ${quote(path.join(bin.logDir, `${name}.calls`))}\n${body}\n`,
    { mode: 0o755 },
  )
  return file
}

const fixture = (name: string) =>
  fs.readFileSync(
    new URL(`../../src/main/services/backends/fixtures/${name}`, import.meta.url),
    'utf8',
  )

/**
 * What a backend prints for the help the app reads (`Backend.requires.helpArgs`):
 * `linux-wallpaperengine --help` as our fork's 1.5.0 release prints it, listing
 * every flag the renderer and the maker pass, and `engineUpstream` as upstream's
 * `ApplicationContext.cpp` (read 2026-10-28) prints it, without `--headless` and
 * `--frame-stream`; `awww img --help` as clap prints it, from awww 0.12.1, and
 * `awwwImgNoCache` as later builds (awww's `main` since 2bc35c9) print it, with
 * `--no-cache`; and `swaybg --help`
 * on stdout, from the `usage` string of swaybg's `main.c`: `swaybg` as 1.0 to 1.2.0
 * print it, and `swaybgArgNames` as 1.2.1 and 1.2.2 do, with argument names.
 */
export const BACKEND_HELP = {
  engine: fixture('linux-wallpaperengine-help.txt'),
  engineUpstream: fixture('linux-wallpaperengine-help-upstream.txt'),
  awwwImg: fixture('awww-img-help.txt'),
  awwwImgNoCache: fixture('awww-img-help-no-cache.txt'),
  swaybg: fixture('swaybg-help-1.0.txt'),
  swaybgArgNames: fixture('swaybg-help-1.2.2.txt'),
} as const

/**
 * The app's own linux-wallpaperengine, downloaded from our fork's release, with
 * `requires.since` held at 1.2.0. The app's `since` moves to the fork's latest
 * release at each app release; tests of versions read this one, so they don't.
 */
export const FORK_ENGINE: Backend = {
  ...WALLPAPER_ENGINE_BACKEND,
  requires: { ...WALLPAPER_ENGINE_BACKEND.requires!, since: '1.2.0' },
}

/**
 * linux-wallpaperengine as package managers hold it: upstream's `-git` build in the
 * AUR and chaotic-aur, and nixpkgs. The app's own backend downloads our fork's
 * release instead (`packages.release`); this one keeps the package-manager routes,
 * which swaybg and awww also take, tested on a program that is built from source.
 */
export const PACKAGED_ENGINE: Backend = {
  ...FORK_ENGINE,
  packages: {
    pacman: 'linux-wallpaperengine-git',
    aur: 'linux-wallpaperengine-git',
    nix: 'linux-wallpaperengine',
  },
}

/** Bash that prints `text` exactly, for a fake's help. */
export const printText = (text: string): string => `cat <<'LWE_TEXT_END'\n${text}LWE_TEXT_END`

/**
 * The fake `linux-wallpaperengine`. It writes its argv, NUL separated and ended
 * by a record separator, to `backend.<pid>.args`, then `exec`s `sleep` under the command line
 * `linux-wallpaperengine <args>`, so the app finds it by the same patterns as the
 * real backend and real SIGSTOP, SIGCONT and SIGKILL reach it. A `--bg`
 * value holding `exit-early` dies at once, as a backend that cannot
 * load its wallpaper does. A wallpaper folder holding `backend-stderr.txt` has
 * that written to stderr, and one holding `backend-exits` dies after writing it.
 * `--help` prints the real help (`BACKEND_HELP.engine`) and exits, as the real one
 * does, so the app's check of its version passes and never leaves a backend running.
 * `--check-model` says every file is a model it can draw.
 *
 * With `real`, the path of a real linux-wallpaperengine, it records its argv the
 * same way and then becomes that program, with the same pid and run marker, and
 * `--help` reaches the real one.
 */
export const writeFakeBackend = (bin: FakeBin, real?: string): string =>
  writeScript(
    bin,
    'linux-wallpaperengine',
    [
      ...(real === undefined
        ? [
            `if [ "$*" = --help ]; then ${printText(BACKEND_HELP.engine)}\nexit 0; fi`,
            `if [ "$*" = --version ]; then printf '%s\\n' ${quote(WALLPAPER_ENGINE_BACKEND.requires?.since ?? '')}; exit 0; fi`,
            'if [ "$1" = --check-model ]; then echo model; exit 0; fi',
          ]
        : []),
      `printf '%s\\0' "$@" $'\\x1e' > ${quote(bin.logDir)}/backend.$$.args`,
      ...(real === undefined
        ? [
            // The daemon, which takes its wallpapers over the socket
            `case " $* " in *" --daemon "*) exec -a linux-wallpaperengine ${quote(process.execPath)} ${quote(FAKE_DAEMON)} ${quote(bin.logDir)} "$@";; esac`,
            'case " $* " in *exit-early*) echo "cannot load scene" >&2; exit 1;; esac',
            // A wallpaper folder can script the backend: what it writes to stderr, and whether it dies
            'for arg in "$@"; do',
            '  [ -f "$arg/backend-stderr.txt" ] && cat "$arg/backend-stderr.txt" >&2',
            '  [ -e "$arg/backend-exits" ] && exit 1',
            'done',
            'exec -a "linux-wallpaperengine $*" sleep 600',
          ]
        : [`exec -a linux-wallpaperengine ${quote(real)} "$@"`]),
    ].join('\n'),
  )

/**
 * A fake `swaybg`, in place of the guarded stub. Like the fake
 * `linux-wallpaperengine`, it records its argv to `backend.<pid>.args`, so
 * `liveBackends` lists it with its command line `swaybg <args>`, and stays alive
 * under that name. An `--image` path holding `exit-early` dies at once, as swaybg
 * does with an image it cannot read. `--help` prints `help` on stdout and exits.
 */
export const writeFakeSwaybg = (bin: FakeBin, help: string = BACKEND_HELP.swaybg): string =>
  writeScript(
    bin,
    'swaybg',
    [
      `if [ "$*" = --help ]; then ${printText(help)}\nexit 0; fi`,
      `printf '%s\\0' "$@" $'\\x1e' > ${quote(bin.logDir)}/backend.$$.args`,
      'case " $* " in *exit-early*) echo "Failed to load image" >&2; exit 1;; esac',
      'exec -a "swaybg $*" sleep 600',
    ].join('\n'),
  )

/** The variables a fake awww records from its environment: the cache home, and those the app must not pass on. */
const AWWW_RECORDED_VARS = '${!AWWW_@} INVERT_Y NOTIFY_SOCKET XDG_CACHE_HOME'

// Appends one line of `name=value ` for each recorded variable that is set to `file`
const recordAwwwEnv = (file: string) =>
  `for name in ${AWWW_RECORDED_VARS}; do [ -n "\${!name+set}" ] && printf '%s=%s ' "$name" "\${!name}"; done >> ${file}; echo >> ${file}`

// Reads `--namespace <n>`, `--namespace=<n>` or `-n <n>` from the arguments into $namespace
const AWWW_NAMESPACE_OF_ARGS = [
  'namespace=""',
  'args=("$@")',
  'for ((i = 0; i < ${#args[@]}; i++)); do',
  '  case "${args[i]}" in --namespace|-n) namespace="${args[i+1]}";; --namespace=*) namespace="${args[i]#--namespace=}";; esac',
  'done',
].join('\n')

/**
 * A fake awww: `awww-daemon` and the `awww` client, in place of the guarded stub.
 *
 * `awww-daemon` records its argv to `backend.<pid>.args`, so `liveBackends`
 * lists it as `awww-daemon <args>`, records its environment to
 * `awww-daemon.<pid>.env`, writes its pid to `awww-daemon.<namespace>.pid` as
 * the socket it listens on, and stays alive under that name. While
 * `awww-daemon.fail` is in the log folder, it prints that file and exits at
 * once, as the real one does without a layer shell.
 *
 * `awww` records each call (`callsOf(bin, 'awww')`) and its environment
 * (`awww.env`, one line a call). `img --help` prints `help`. Every other command
 * needs the daemon of its `--namespace` alive, or fails as the real one does
 * ("Socket file not found"). `img` refuses `--no-cache` when `help` lacks it,
 * with awww 0.12.1's message, and fails on an image path holding `exit-early` and on a
 * screen with an `awww.fail.<screen>` file.
 * What each daemon shows is kept in `awww-daemon.<pid>.shown`, one
 * `<screen>\t<image>` line a draw and `<screen>\t-` a clear: read it with `awwwShown`.
 */
export const writeFakeAwww = (bin: FakeBin, help: string = BACKEND_HELP.awwwImgNoCache): void => {
  const log = quote(bin.logDir)
  writeScript(
    bin,
    'awww-daemon',
    [
      // Without a layer shell the real daemon exits at once, saying why
      `if [ -e ${log}/awww-daemon.fail ]; then cat ${log}/awww-daemon.fail >&2; exit 1; fi`,
      `printf '%s\\0' "$@" $'\\x1e' > ${log}/backend.$$.args`,
      recordAwwwEnv(`${log}/awww-daemon.$$.env`),
      AWWW_NAMESPACE_OF_ARGS,
      `echo $$ > ${log}/"awww-daemon.$namespace.pid"`,
      'exec -a "awww-daemon $*" sleep 600',
    ].join('\n'),
  )
  const refuseNoCache = help.includes('--no-cache')
    ? ':'
    : `case " $* " in *" --no-cache "*) printf '%s\\n' "error: unexpected argument '--no-cache' found" "" "  tip: to pass '--no-cache' as a value, use '-- --no-cache'" >&2; exit 2;; esac`
  writeScript(
    bin,
    'awww',
    [
      `if [ "$1 $2" = "img --help" ]; then ${printText(help)}\nexit 0; fi`,
      recordAwwwEnv(`${log}/awww.env`),
      AWWW_NAMESPACE_OF_ARGS,
      `daemon=$(cat ${log}/"awww-daemon.$namespace.pid" 2>/dev/null)`,
      'if [ -z "$daemon" ] || ! kill -0 "$daemon" 2>/dev/null; then',
      '  echo "Error: Socket file not found. Are you sure awww-daemon is running?" >&2; exit 1',
      'fi',
      'outputs=""',
      'for ((i = 0; i < ${#args[@]}; i++)); do case "${args[i]}" in --outputs|-o) outputs="${args[i+1]}";; esac; done',
      `shown=${log}/awww-daemon.$daemon.shown`,
      'case "$1" in',
      '  img)',
      `    ${refuseNoCache}`,
      '    image="${args[-1]}"',
      '    case "$image" in *exit-early*) echo "failed to decode image" >&2; exit 1;; esac',
      `    if [ -e ${log}/"awww.fail.$outputs" ]; then echo "no such output" >&2; exit 1; fi`,
      `    for screen in \${outputs//,/ }; do printf '%s\\t%s\\n' "$screen" "$image" >> "$shown"; done`,
      '    ;;',
      `  clear) for screen in \${outputs//,/ }; do printf '%s\\t-\\n' "$screen" >> "$shown"; done ;;`,
      'esac',
      'exit 0',
    ].join('\n'),
  )
}

/** What the awww daemon `pid` shows on each screen, from the fake client's draws: an image path, or `-` once cleared. */
export const awwwShown = (bin: FakeBin, pid: number): Map<string, string> => {
  let text = ''
  try {
    text = fs.readFileSync(path.join(bin.logDir, `awww-daemon.${pid}.shown`), 'utf8')
  } catch {
    /* it drew nothing */
  }
  const shown = new Map<string, string>()
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab > 0) shown.set(line.slice(0, tab), line.slice(tab + 1))
  }
  return shown
}

/** The variables each awww call or daemon ran with, one record a run, from `awww.env` and `awww-daemon.<pid>.env`. */
export const awwwEnvironments = (bin: FakeBin): Record<string, string>[] =>
  fs
    .readdirSync(bin.logDir)
    .filter((file) => file === 'awww.env' || /^awww-daemon\.\d+\.env$/.test(file))
    .flatMap((file) => fs.readFileSync(path.join(bin.logDir, file), 'utf8').split('\n'))
    .filter((line) => line.trim())
    .map((line) =>
      Object.fromEntries(
        line
          .trim()
          .split(' ')
          .map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]),
      ),
    )

/** One monitor a fake display tool reports. */
export interface FakeMonitor {
  name: string
  width: number
  height: number
  x?: number
  y?: number
  refreshRate?: number
  primary?: boolean
  /** Hyprland's scale and rotation (1 is a quarter turn); only `hyprctl` reports them. */
  scale?: number
  transform?: number
}

/**
 * Fake `xrandr`, `hyprctl`, `wlr-randr` and `gnome-randr` that report `monitors`
 * through `via`; the others fail as when their compositor is not running.
 * Call it again to plug or unplug monitors.
 */
export const writeFakeDisplays = (
  bin: FakeBin,
  monitors: readonly FakeMonitor[],
  via: 'xrandr' | 'hyprctl' = 'xrandr',
): void => {
  const xrandr = monitors
    .map(
      (m) =>
        `${m.name} connected ${m.primary ? 'primary ' : ''}${m.width}x${m.height}+${m.x ?? 0}+${m.y ?? 0} (normal) 600mm x 340mm\n` +
        `   ${m.width}x${m.height}     ${(m.refreshRate ?? 60).toFixed(2)}*+`,
    )
    .join('\n')
  const hyprctl = JSON.stringify(
    monitors.map((m) => ({
      name: m.name,
      width: m.width,
      height: m.height,
      x: m.x ?? 0,
      y: m.y ?? 0,
      refreshRate: m.refreshRate ?? 60,
      scale: m.scale ?? 1,
      transform: m.transform ?? 0,
      focused: m.primary ?? false,
    })),
  )
  const fail = 'echo "not running" >&2; exit 1'
  writeScript(bin, 'xrandr', via === 'xrandr' ? `cat <<'EOF'\n${xrandr}\nEOF` : fail)
  writeScript(bin, 'hyprctl', via === 'hyprctl' ? `cat <<'EOF'\n${hyprctl}\nEOF` : fail)
  writeScript(bin, 'wlr-randr', fail)
  writeScript(bin, 'gnome-randr', fail)
}

/**
 * Fake desktop portal tools (`gdbus`, `busctl`, `dbus-send`). With no answer the
 * portal is missing, as outside a desktop session; otherwise `gdbus` answers the
 * color scheme and accent color reads as the real portal does.
 */
export const writeFakePortal = (
  bin: FakeBin,
  answer?: { scheme?: 'dark' | 'light'; accent?: readonly [number, number, number] },
): void => {
  const scheme = answer?.scheme === undefined ? 0 : answer.scheme === 'dark' ? 1 : 2
  const accent = answer?.accent ? `(<<(${answer.accent.join(', ')})>>,)` : ''
  writeScript(
    bin,
    'gdbus',
    answer === undefined
      ? 'exit 1'
      : [
          'case " $* " in',
          `  *" color-scheme "*) echo "(<<uint32 ${scheme}>>,)";;`,
          `  *" accent-color "*) ${accent ? `echo ${quote(accent)}` : 'exit 1'};;`,
          '  *) exit 1;;',
          'esac',
        ].join('\n'),
  )
  writeScript(bin, 'busctl', 'exit 1')
  writeScript(bin, 'dbus-send', 'exit 1')
}

/** One answer of a stubbed command: for argv `args` joined by spaces, or for any argv when left out. */
export interface StubAnswer {
  args?: string
  stdout?: string
  stderr?: string
  /** Bash run after the output and before the exit, such as an installer writing the program it installs. */
  script?: string
  exitCode?: number
}

/**
 * A stub of `name` that records its calls and answers from `answers`, the first
 * match winning; with no match it fails with exit code 127. For package-manager
 * owner lookups (`pacman -Qo`, `dpkg -S`, `rpm -qf`) and anything else a fast
 * test must never run for real, such as `pkexec` or `sudo`.
 */
export const writeStub = (bin: FakeBin, name: string, answers: readonly StubAnswer[] = []) => {
  const cases = answers.map(({ args, stdout = '', stderr = '', script = '', exitCode = 0 }) => {
    const pattern = args === undefined ? '*' : quote(args)
    const out = stdout ? `printf '%s' ${quote(stdout)}; ` : ''
    const err = stderr ? `printf '%s' ${quote(stderr)} >&2; ` : ''
    const run = script ? `${script}\n` : ''
    return `  ${pattern}) ${out}${err}${run}exit ${exitCode};;`
  })
  writeScript(
    bin,
    name,
    [
      'case "$*" in',
      ...cases,
      `  *) echo "${name}: stubbed in tests" >&2; exit 127;;`,
      'esac',
    ].join('\n'),
  )
}

/** Programs a fast test must never run for real. Each is stubbed to fail until a test answers it. */
export const GUARDED_COMMANDS = [
  'pkexec',
  'sudo',
  'pacman',
  'yay',
  'paru',
  'dpkg',
  'dpkg-query',
  'apt',
  'apt-get',
  'rpm',
  'dnf',
  'zypper',
  'flatpak',
  'nix',
  'nix-env',
  'awww',
  'swww',
  'swaybg',
  // Lists the user's own processes, such as their real swaybg; a test answers it with its own
  'ps',
] as const

/** The argv of every call of fake `name`, oldest first. */
export const callsOf = (bin: FakeBin, name: string): string[][] => {
  let text: string
  try {
    text = fs.readFileSync(path.join(bin.logDir, `${name}.calls`), 'utf8')
  } catch {
    return []
  }
  const calls: string[][] = [[]]
  for (const arg of text.split('\0').slice(0, -1)) {
    if (arg === CALL_END) calls.push([])
    else calls.at(-1)?.push(arg)
  }
  return calls.slice(0, -1)
}

/** What a live fake daemon was started with, was told, and shows on each screen. */
export interface FakeDaemon {
  pid: number
  argv: string[]
  commands: { cmd: string; args?: Record<string, unknown> }[]
  screens: Record<string, Record<string, unknown>>
  global: Record<string, unknown>
}

/** Every fake `linux-wallpaperengine --daemon` of this run still alive. */
export const liveDaemons = (bin: FakeBin): FakeDaemon[] =>
  liveBackends(bin).flatMap(({ pid, args }) => {
    if (!args.includes('--daemon')) return []
    try {
      const state = JSON.parse(
        fs.readFileSync(path.join(bin.logDir, `daemon.${pid}.json`), 'utf8'),
      ) as Omit<FakeDaemon, 'pid'>
      return [{ pid, ...state }]
    } catch {
      return []
    }
  })

// ── Processes ──────────────────────────────────────────────────────────────

/** One live process of a run, read from /proc. */
export interface RunProcess {
  pid: number
  /** The argv it was started with, exactly; for the fake backend, without the program name. */
  args: string[]
  /** Its command line as `pkill -f` sees it. */
  commandLine: string
  /** Held with SIGSTOP. */
  stopped: boolean
}

const readProc = (pid: number, file: string): string | null => {
  try {
    return fs.readFileSync(`/proc/${pid}/${file}`, 'utf8')
  } catch {
    return null
  }
}

// The process state letter from /proc/<pid>/stat; `comm` may hold spaces and parentheses
const stateOf = (pid: number): string | null => {
  const stat = readProc(pid, 'stat')
  return stat === null ? null : (stat.slice(stat.lastIndexOf(')') + 2).split(' ')[0] ?? null)
}

const carriesMarker = (pid: number, runId: string) =>
  readProc(pid, 'environ')?.split('\0').includes(`${RUN_MARKER_VAR}=${runId}`) ?? false

// Whether a fake has become the program it stands for. Until its `exec` is done it is
// still bash, and /proc shows no environment for a moment while it changes over
const isBackend = (pid: number) => {
  const commandLine = readProc(pid, 'cmdline')
  return Boolean(commandLine) && !/^\S*bash\0/.test(commandLine ?? '')
}

const isAlive = (pid: number) => {
  const state = stateOf(pid)
  return state !== null && state !== 'Z' && state !== 'X'
}

// The argv a backend recorded, or null while it is still writing it: the shell
// creates the file empty before printf fills it, so a reader can catch it part way
const recordedArgs = (bin: FakeBin, pid: number): string[] | null => {
  const recorded = fs.readFileSync(path.join(bin.logDir, `backend.${pid}.args`), 'utf8')
  const end = `${CALL_END}\0`
  if (!recorded.endsWith(end)) return null
  const args = recorded.slice(0, -end.length)
  return args === '' ? [] : args.slice(0, -1).split('\0')
}

/**
 * Every fake backend of this run still alive that has finished recording its argv
 * and runs under its own command line, by the pids it recorded. A pid the system reused for another process is left
 * out, as it no longer carries the marker.
 */
export const liveBackends = (bin: FakeBin): RunProcess[] =>
  fs
    .readdirSync(bin.logDir)
    .flatMap((file) => /^backend\.(\d+)\.args$/.exec(file)?.[1] ?? [])
    .map(Number)
    .filter((pid) => isAlive(pid) && isBackend(pid) && carriesMarker(pid, bin.runId))
    .flatMap((pid) => {
      const args = recordedArgs(bin, pid)
      if (args === null) return []
      return [
        {
          pid,
          args,
          commandLine: (readProc(pid, 'cmdline') ?? '').split('\0').join(' ').trim(),
          stopped: stateOf(pid) === 'T',
        },
      ]
    })
    .toSorted((a, b) => a.pid - b.pid)

/** Whether process `pid` is alive (not exited, not a zombie). */
export const processAlive = isAlive

/**
 * Start a process of this run that is not the app's: `commandLine` becomes its
 * whole argv[0], as `pkill -f` sees it. For decoys that must survive, and for
 * backends a crashed run left behind, which the app must clear.
 */
export const spawnRunProcess = (bin: FakeBin, commandLine: string): number => {
  const child = spawn(
    'bash',
    ['-c', `export ${RUN_MARKER_VAR}=${quote(bin.runId)}; exec -a ${quote(commandLine)} sleep 600`],
    { detached: true, stdio: 'ignore' },
  )
  child.unref()
  if (child.pid === undefined) throw new Error(`Could not start ${commandLine}`)
  return child.pid
}

/**
 * SIGKILL every process carrying this run's marker: fakes, decoys and leftovers.
 * Scans /proc, so it also finds what a test lost track of. Never `pkill`s by name.
 */
export const killRunProcesses = (runId: string): number => {
  let killed = 0
  for (const entry of fs.readdirSync('/proc')) {
    const pid = Number(entry)
    if (!Number.isInteger(pid) || pid === process.pid || !carriesMarker(pid, runId)) continue
    try {
      process.kill(pid, 'SIGCONT')
      process.kill(pid, 'SIGKILL')
      killed++
    } catch {
      /* gone already */
    }
  }
  return killed
}

/** Resolves once `check` holds, or rejects after `timeoutMs` with what it last saw. */
export const waitFor = async <T>(
  read: () => T | Promise<T>,
  check: (value: T) => boolean,
  { timeoutMs = 2000, intervalMs = 10 } = {},
): Promise<T> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (check(value)) return value
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms; last saw ${JSON.stringify(value)}`)
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}
