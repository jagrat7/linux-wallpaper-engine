import type {
  ApplyWallpaperOptions,
  WallpaperOverrides,
} from '../../../../shared/contracts/wallpaper'
import { escapeRegExp, hostExecFileAsync } from '../../../utils/host'

// ── Finding linux-wallpaperengine by command line ──────────────────────────

// Matches the backend executable itself, whether plain, absolute or Nix-wrapped.
// Needs -f: plain pgrep only sees the 15-char comm, which truncates the name.
export const BACKEND_PROCESS_PATTERN = '^[^ ]*linux-wallpaperengine[^ ]*( |$)'

/** A pattern matching a backend run with `flag value` as a whole argument. */
export const backendArgPattern = (flag: string, value: string): string =>
  `linux-wallpaperengine.*${escapeRegExp(flag)} ${escapeRegExp(value)}( |$)`

/** Command lines of every running backend, including ones this instance has no handle for. */
export const listBackendProcesses = async (): Promise<string[]> => {
  const { stdout } = await hostExecFileAsync('pgrep', ['-af', BACKEND_PROCESS_PATTERN]).catch(
    () => ({ stdout: '' }),
  )
  return stdout.split('\n').filter((line) => line.trim().length > 0)
}

// A windowed backend's own flag, right after the executable (and its optional
// `--window` geometry). A per-screen backend starts with `--screen-root`, so a
// windowed pattern never matches one running the same wallpaper or playlist.
const windowedPattern = (flag: string, value: string): string =>
  `linux-wallpaperengine[^ ]* (--window [^ ]+ )?${escapeRegExp(flag)} ${escapeRegExp(value)}( |$)`

/**
 * The command-line pattern of the backend drawing on `screen`. A real screen is
 * found by its `--screen-root`. The window-mode `'default'` screen has none, so
 * it is found by the playlist or wallpaper it leads with.
 */
export const screenPattern = (
  screen: string,
  { playlist, backgroundId }: { playlist?: string; backgroundId?: string },
): string | null => {
  if (screen !== 'default') return backendArgPattern('--screen-root', screen)
  if (playlist) return windowedPattern('--playlist', playlist)
  return backgroundId ? windowedPattern('--bg', backgroundId) : null
}

// ── Building the command line ──────────────────────────────────────────────

/** The screen key of the one window window mode draws in, rather than a real screen. */
export const WINDOW_SCREEN = 'default'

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
