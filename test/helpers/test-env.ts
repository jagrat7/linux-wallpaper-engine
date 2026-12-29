import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  GUARDED_COMMANDS,
  RUN_MARKER_VAR,
  callsOf,
  killRunProcesses,
  liveBackends,
  spawnRunProcess,
  writeFakeBackend,
  writeFakeDisplays,
  writeFakePortal,
  writeStub,
  type FakeBin,
  type FakeMonitor,
  type StubAnswer,
} from './fake-commands'
import { createSteamLibrary, type FakeWallpaper, type SteamLibrary } from './steam-library'

// One isolated machine for a test: its own HOME and XDG folders, its own database
// file, a Steam library, and fake host programs as the only ones on PATH. The same fixture
// serves the fast property tests here, the e2e tests and the UI checks: point the
// app at `env.vars` and it never sees the user's files, screens or backends.

export interface TestEnvOptions {
  /** Wallpapers in the Steam library at `~/.local/share/Steam`. */
  wallpapers?: readonly FakeWallpaper[]
  /** Monitors the fake display tools report. Defaults to two. */
  monitors?: readonly FakeMonitor[]
  /** XDG_CURRENT_DESKTOP, which picks the system theme provider. */
  desktop?: string
  /** A Wayland session, where one Lovely daemon draws every screen. An X11 one otherwise. */
  wayland?: boolean
  /** Leave out the fake backend, as on a machine without Lovely (PATH holds no real one either). */
  noBackend?: boolean
  /**
   * The path of a real Lovely to run in place of the fake one, which
   * still records each argv. For the release's backend tests (docs/testing.md).
   */
  realBackend?: string
}

export interface TestEnv {
  /** Unique to this environment; every fake process carries it as `LWE_TEST_RUN`. */
  runId: string
  /** A short form of `runId`, to make screen names no other run can use. */
  tag: string
  root: string
  home: string
  /** XDG_CONFIG_HOME; the app's userData folder (settings, old JSON files) is inside it. */
  configDir: string
  userData: string
  /** The app's database file. */
  dbPath: string
  /** The only folder on PATH, and where its fakes record their calls. */
  bin: FakeBin
  steam: SteamLibrary
  /** The environment variables this machine runs with, for a child process (e2e, UI checks). */
  vars: Record<string, string>
  /** A screen name unique to this run, such as `<tag>-DP-1`, so a pattern can never reach a real screen. */
  screen(name: string): string
  setMonitors(monitors: readonly FakeMonitor[], via?: 'xrandr' | 'hyprctl'): void
  setPortal(answer?: Parameters<typeof writeFakePortal>[1]): void
  stub(name: string, answers: readonly StubAnswer[]): void
  calls(name: string): string[][]
  readonly liveBackends: () => ReturnType<typeof liveBackends>
  /** Starts a process of this run outside the app, such as a decoy or a leftover backend. */
  spawn(commandLine: string): number
  /** Kills every process of this run, restores process.env and deletes the folders. */
  dispose(): void
}

// System tools the app and the fakes may run. PATH holds only the run's bin
// folder, with these linked into it, so a real Lovely, package
// manager or `sudo` elsewhere on the machine can never be found
const HOST_TOOLS = [
  'bash',
  'sh',
  'env',
  'sleep',
  'cat',
  'pkill',
  'du',
  'file',
  'ffprobe',
  // A backend downloaded from its release is unpacked with them
  'tar',
  'gzip',
  // A live preview plays from a linked copy of its project
  'cp',
]

const linkHostTools = (binDir: string) => {
  const dirs = (process.env.PATH ?? '/usr/bin:/bin').split(':').filter(Boolean)
  for (const tool of HOST_TOOLS) {
    const found = dirs
      .map((dir) => path.join(dir, tool))
      .find((file) => {
        try {
          fs.accessSync(file, fs.constants.X_OK)
          return true
        } catch {
          return false
        }
      })
    if (found) fs.symlinkSync(fs.realpathSync(found), path.join(binDir, tool))
  }
}

const ENV_KEYS = [
  'HOME',
  'PATH',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_CACHE_HOME',
  'XDG_CURRENT_DESKTOP',
  'OMARCHY_PATH',
  'XDG_RUNTIME_DIR',
  'WAYLAND_DISPLAY',
  'DBUS_SESSION_BUS_ADDRESS',
  RUN_MARKER_VAR,
] as const

/**
 * Create an isolated machine and point this process at it through `process.env`.
 * Import app modules only after this, since some read HOME when they load.
 * Call `dispose()` in `afterAll`/`afterEach`.
 */
export const createTestEnv = (options: TestEnvOptions = {}): TestEnv => {
  const runId = randomUUID()
  const tag = `T${runId.slice(0, 8)}`
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `lwe-test-${tag}-`))
  const home = path.join(root, 'home')
  const configDir = path.join(home, '.config')
  const userData = path.join(configDir, 'linux-wallpaper-engine')
  const bin: FakeBin = { runId, binDir: path.join(root, 'bin'), logDir: path.join(root, 'log') }
  for (const dir of [home, userData, bin.binDir, bin.logDir]) fs.mkdirSync(dir, { recursive: true })

  linkHostTools(bin.binDir)
  const steam = createSteamLibrary(path.join(home, '.local/share/Steam'), options.wallpapers)
  if (!options.noBackend) writeFakeBackend(bin, options.realBackend)
  for (const name of GUARDED_COMMANDS) writeStub(bin, name)
  writeFakePortal(bin)
  const screen = (name: string) => `${tag}-${name}`
  writeFakeDisplays(
    bin,
    options.monitors ?? [
      { name: screen('DP-1'), width: 2560, height: 1440, primary: true },
      { name: screen('HDMI-A-1'), width: 1920, height: 1080, x: 2560 },
    ],
  )

  const vars: Record<string, string> = {
    HOME: home,
    PATH: bin.binDir,
    XDG_CONFIG_HOME: configDir,
    XDG_DATA_HOME: path.join(home, '.local/share'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_CURRENT_DESKTOP: options.desktop ?? 'test',
    // Never the themes of an Omarchy this machine runs on
    OMARCHY_PATH: path.join(home, '.local/share/omarchy'),
    XDG_RUNTIME_DIR: root,
    ...(options.wayland && { WAYLAND_DISPLAY: 'wayland-lwe-test' }),
    // No real session bus: the portal is the fake one or none
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, 'no-bus')}`,
    [RUN_MARKER_VAR]: runId,
  }
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
  Object.assign(process.env, vars)
  // The machine running the tests may be a Wayland one; this one is only when asked
  if (!options.wayland) delete process.env.WAYLAND_DISPLAY

  let disposed = false
  return {
    runId,
    tag,
    root,
    home,
    configDir,
    userData,
    dbPath: path.join(userData, 'library.db'),
    bin,
    steam,
    vars,
    screen,
    setMonitors: (monitors, via) => writeFakeDisplays(bin, monitors, via),
    setPortal: (answer) => writeFakePortal(bin, answer),
    stub: (name, answers) => writeStub(bin, name, answers),
    calls: (name) => callsOf(bin, name),
    liveBackends: () => liveBackends(bin),
    spawn: (commandLine) => spawnRunProcess(bin, commandLine),
    dispose() {
      if (disposed) return
      disposed = true
      killRunProcesses(runId)
      for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key]
        else process.env[key] = saved[key]
      }
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

/**
 * A machine for a child process only, such as the packaged app: `env.vars`
 * holds its variables, and this process's own environment is left as it was.
 */
export const createChildTestEnv = (options: TestEnvOptions = {}): TestEnv => {
  const saved = { ...process.env }
  const env = createTestEnv(options)
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
  return env
}
