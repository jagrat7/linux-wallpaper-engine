import { createHash } from 'node:crypto'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type WallpaperTransition,
} from '@wallpaperx/contracts/app'
import {
  WINDOW_SCREEN,
  type ApplyWallpaperOptions,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { ENGINE } from '@wallpaperx/contracts/engine'
import { escapeRegExp } from '../../utils/host'
import type { DaemonSettings, ShowArgs } from './engine.types'

// How long a compatibility probe runs before what it wrote counts as its verdict
export const PROBE_TIMEOUT_MS = 5000

// How long a probe that died waits for the rest of its output, which can still be in the pipe
export const PROBE_DRAIN_MS = 1000

// ── Finding Lovely by command line ─────────────────────────────────────────

// The program, wherever it runs from, as itself or behind a Nix wrapper. Under its former name
// too: a crashed run of an earlier release leaves one drawing on the screens. A folder named
// `lovely` is not the program
const PROGRAM = `(^|/)\\.?(${ENGINE.command}|${ENGINE.formerCommand})(-[^ /]*)?`

/** A pattern matching a backend run with `flag value` as a whole argument. */
export const backendArgPattern = (flag: string, value: string): string =>
  `${PROGRAM}( .*)? ${escapeRegExp(flag)} ${escapeRegExp(value)}( |$)`

// A windowed backend's own flag, right after the executable (and its optional
// `--window` geometry). A per-screen backend starts with `--screen-root`, so a
// windowed pattern never matches one running the same wallpaper or playlist.
const windowedPattern = (flag: string, value: string): string =>
  `${PROGRAM} (--window [^ ]+ )?${escapeRegExp(flag)} ${escapeRegExp(value)}( |$)`

/**
 * The command-line patterns of a backend drawing on `screen`. A real screen is
 * found by its `--screen-root`. The window-mode `'default'` screen has none, so
 * it is found by the wallpaper it shows, or by the playlist a release before
 * native playlists started it with (`--playlist`), which a crash can leave running.
 */
export const screenPatterns = (
  screen: string,
  { playlist, backgroundId }: { playlist?: string; backgroundId?: string },
): string[] => {
  if (screen !== WINDOW_SCREEN) return [backendArgPattern('--screen-root', screen)]
  return [
    ...(backgroundId ? [windowedPattern('--bg', backgroundId)] : []),
    ...(playlist ? [windowedPattern('--playlist', playlist)] : []),
  ]
}

// ── What earlier versions of the app drew images with ──────────────────────

/**
 * The command-line pattern of a swaybg the app started on `screen` with `file`. It
 * names the image too, so one the compositor or the user runs is never matched.
 */
export const formerSwaybgPattern = (screen: string, file: string): string =>
  `swaybg --output ${escapeRegExp(screen)} --image ${escapeRegExp(file)} --mode `

/** The command-line pattern of the awww daemon the app started, in its own namespace and nobody else's. */
export const formerAwwwPattern = (): string => `^awww-daemon --namespace ${appNamespace()} `

// ── Building the command line ──────────────────────────────────────────────

const WINDOW_SIZE_PATTERN = /^(\d+)x(\d+)$/

/** The `--window` geometry of a window-size setting such as `800x600`; `'emit-flag'` when it names none. */
export const parseWindowGeometry = (
  size: string | null | undefined,
): ApplyWallpaperOptions['windowed'] => {
  const match = size?.trim().match(WINDOW_SIZE_PATTERN)
  if (!match) return 'emit-flag'

  const [, width, height] = match
  const parsed = {
    x: 0,
    y: 0,
    width: Number(width),
    height: Number(height),
  }

  if (parsed.width <= 0 || parsed.height <= 0) return 'emit-flag'

  return parsed
}

/**
 * How the wallpaper in `folder`, or that image or video file, plays on `screens` with the settings as they
 * are now. The window-mode screen draws in a window of the size the settings give.
 */
export const startOptions = (
  settings: AppSettings,
  folder: string,
  screens: readonly string[],
): ApplyWallpaperOptions => ({
  backgroundId: folder,
  scaling: settings.defaultScaling,
  fps: settings.fps,
  volume: settings.volume,
  silent: settings.silent,
  noAutomute: settings.noAutomute,
  noAudioProcessing: !settings.audioProcessing,
  disableMouse: settings.disableMouse,
  disableParallax: settings.disableParallax,
  disableParticles: settings.disableParticles,
  noFullscreenPause: !settings.pauseOnFullscreen,
  windowed: screens.includes(WINDOW_SCREEN)
    ? parseWindowGeometry(settings.windowGeometry)
    : undefined,
})

/**
 * Where the backend draws. A windowed wallpaper gets its `--window` geometry
 * (none for `'emit-flag'`). Otherwise each real screen gets a `--screen-root`;
 * the window-mode screen gets none.
 */
export const placementArgs = (
  screens: readonly string[],
  windowed?: ApplyWallpaperOptions['windowed'],
): string[] => {
  if (windowed) {
    if (windowed === 'emit-flag') return []
    const { x, y, width, height } = windowed
    return ['--window', `${x}x${y}x${width}x${height}`]
  }
  return screens
    .filter((screen) => screen !== WINDOW_SCREEN)
    .flatMap((screen) => ['--screen-root', screen])
}

/**
 * How one wallpaper plays: audio, fps, mouse, parallax, particles, scaling,
 * its custom properties and the assets folder. Its overrides win over `options`.
 */
export const engineArgs = (
  options: ApplyWallpaperOptions,
  overrides: WallpaperOverrides,
  assetsDir: string | null | undefined,
): string[] => {
  const args: string[] = []
  const volume = overrides.volume ?? options.volume
  const noAudioProcessing =
    overrides.audioProcessing !== undefined ? !overrides.audioProcessing : options.noAudioProcessing
  const disableMouse = overrides.disableMouse ?? options.disableMouse
  const disableParallax = overrides.disableParallax ?? options.disableParallax
  const disableParticles = overrides.disableParticles ?? options.disableParticles
  const scaling = overrides.scaling ?? options.scaling
  const customProperties = overrides.customProperties ?? {}

  if (options.silent) {
    args.push('--silent')
  } else if (volume !== undefined) {
    args.push('--volume', volume.toString())
  }

  if (options.noAutomute) args.push('--noautomute')
  if (noAudioProcessing) args.push('--no-audio-processing')
  if (options.fps) args.push('--fps', options.fps.toString())
  if (disableMouse) args.push('--disable-mouse')
  if (disableParallax) args.push('--disable-parallax')
  if (disableParticles) args.push('--disable-particles')
  if (options.noFullscreenPause) args.push('--no-fullscreen-pause')
  if (scaling && scaling !== 'default') args.push('--scaling', scaling)
  if (assetsDir) args.push('--assets-dir', assetsDir)
  for (const [name, value] of Object.entries(customProperties)) {
    args.push('--set-property', `${name}=${value}`)
  }

  return args
}

/** The full command line of a backend showing one wallpaper on `screens`. */
export const wallpaperArgs = (
  screens: readonly string[],
  options: ApplyWallpaperOptions,
  engine: string[],
): string[] => [
  ...placementArgs(screens, options.windowed),
  '--bg',
  options.backgroundId,
  ...engine,
]

/** The command line of a compatibility probe: the wallpaper in a 1×1 window, silent. */
export const probeArgs = (wallpaperPath: string): string[] => [
  '--window',
  '0x0x1x1',
  '--silent',
  wallpaperPath,
]

// ── The daemon that draws every screen ─────────────────────────────────────

/** How long the daemon may take to answer on its socket after it starts. */
export const DAEMON_READY_TIMEOUT_MS = 5000

/** How often its socket is tried while it starts. */
export const DAEMON_READY_POLL_MS = 25

/** How long a screen may take to get its first picture. The daemon gives a wallpaper five seconds. */
export const DAEMON_COVERED_TIMEOUT_MS = 6000

/** How long one command may take. A large scene loads before `show` answers. */
export const DAEMON_COMMAND_TIMEOUT_MS = 30_000

/** A daemon that dies again within this long is not started another time. */
export const DAEMON_CRASH_WINDOW_MS = 60_000

/** How long a new wallpaper takes to come on. */
export const DAEMON_TRANSITION_MS = 500

/** Where this copy of the app keeps what it can make again. */
export const appCacheHome = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'linux-wallpaper-engine')

/**
 * This copy of the app in the names of what it runs. The same on every launch, so what
 * a crashed run left is found, and another for a copy with its own folders (a dev
 * instance, a test run), so none of them stops another's.
 */
export const appNamespace = (env: NodeJS.ProcessEnv = process.env): string =>
  `wallpaperx-${createHash('sha256').update(appCacheHome(env)).digest('hex').slice(0, 8)}`

/**
 * Where the daemon keeps its state, the app's own so the user's is never read
 * or written. The app says what each screen shows, so the daemon must find
 * nothing to bring back: `daemonSavedState` is emptied before each start.
 */
export const daemonStateHome = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(appCacheHome(env), 'engine')

/** What the daemon saved about its screens. Its logs are beside it and stay. */
export const daemonSavedState = (): string => path.join(daemonStateHome(), 'lwe', 'engine')

/** The socket of this copy of the app's daemon, the same on every launch, so one a crashed run left is found. */
export const daemonSocket = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_RUNTIME_DIR || os.tmpdir(), `${appNamespace(env)}.engine.sock`)

/** The command-line pattern of a daemon this copy of the app started. */
export const daemonPattern = (): string => backendArgPattern('--socket', daemonSocket())

/** The settings of `options` that hold for every screen. */
export const daemonSettings = (
  options: ApplyWallpaperOptions,
  assetsDir: string | null,
  transition: WallpaperTransition,
): DaemonSettings => ({
  fps: options.fps ?? DEFAULT_SETTINGS.fps,
  fullscreen: options.noFullscreenPause ? 'off' : 'pause',
  automute: !options.noAutomute,
  assetsDir,
  transition,
})

/** The daemon's command line. It starts with no wallpaper and waits for commands. */
export const daemonArgs = (settings: DaemonSettings): string[] => [
  '--daemon',
  '--socket',
  daemonSocket(),
  '--fps',
  String(settings.fps),
  '--fullscreen',
  // The command line's name for `off`
  settings.fullscreen === 'off' ? 'keep' : settings.fullscreen,
  ...(settings.automute ? [] : ['--noautomute']),
  ...(settings.assetsDir ? ['--assets-dir', settings.assetsDir] : []),
]

/** How the wallpaper of `options` plays, as the daemon's `show` takes it. Its overrides win. */
export const showArgs = (
  options: ApplyWallpaperOptions,
  overrides: WallpaperOverrides,
): ShowArgs => ({
  path: options.backgroundId,
  scaling: overrides.scaling ?? options.scaling ?? 'default',
  properties: overrides.customProperties ?? {},
  particles: !(overrides.disableParticles ?? options.disableParticles),
  volume: options.silent ? 0 : (overrides.volume ?? options.volume ?? DEFAULT_SETTINGS.volume),
  mouse: !(overrides.disableMouse ?? options.disableMouse),
  audio_processing: overrides.audioProcessing ?? !options.noAudioProcessing,
  parallax: !(overrides.disableParallax ?? options.disableParallax),
})

// What a wallpaper is loaded with; the rest can change while it plays
const loaded = ({ path, scaling, particles, properties }: ShowArgs) =>
  JSON.stringify([
    path,
    scaling,
    particles,
    Object.entries(properties).toSorted(([a], [b]) => (a < b ? -1 : 1)),
  ])

/**
 * The commands that take a screen from `from` to `to` while its wallpaper plays
 * on, or undefined when it has to load again, as for another scaling.
 */
export const liveChanges = (
  from: ShowArgs,
  to: ShowArgs,
): { cmd: string; args: Record<string, unknown> }[] | undefined => {
  if (loaded(from) !== loaded(to)) return undefined
  return [
    ...(from.volume === to.volume ? [] : [{ cmd: 'set-volume', args: { volume: to.volume } }]),
    ...(from.mouse === to.mouse ? [] : [{ cmd: 'set-mouse', args: { enabled: to.mouse } }]),
    ...(from.audio_processing === to.audio_processing
      ? []
      : [{ cmd: 'set-audio', args: { enabled: to.audio_processing } }]),
    ...(from.parallax === to.parallax
      ? []
      : [{ cmd: 'set-parallax', args: { enabled: to.parallax } }]),
  ]
}
