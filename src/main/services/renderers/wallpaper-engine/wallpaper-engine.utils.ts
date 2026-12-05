import type { AppSettings } from '@wallpaperx/contracts/app'
import {
  WINDOW_SCREEN,
  type ApplyWallpaperOptions,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import { escapeRegExp } from '../../../utils/host'
import type { StartResult } from '@wallpaperx/contracts/renderer'

/** The command the renderer runs. */
export const BACKEND = WALLPAPER_ENGINE_BACKEND.command

// How long a compatibility probe runs before what it wrote counts as its verdict
export const PROBE_TIMEOUT_MS = 5000

// How long a probe that died waits for the rest of its output, which can still be in the pipe
export const PROBE_DRAIN_MS = 1000

export const QUITTING_MESSAGE = 'The app is quitting'
export const QUITTING: StartResult = { ok: false, reason: 'failed', message: QUITTING_MESSAGE }

// ── Finding linux-wallpaperengine by command line ──────────────────────────

/** A pattern matching a backend run with `flag value` as a whole argument. */
export const backendArgPattern = (flag: string, value: string): string =>
  `linux-wallpaperengine.*${escapeRegExp(flag)} ${escapeRegExp(value)}( |$)`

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
  if (screen !== WINDOW_SCREEN) return backendArgPattern('--screen-root', screen)
  if (playlist) return windowedPattern('--playlist', playlist)
  return backgroundId ? windowedPattern('--bg', backgroundId) : null
}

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
 * How the wallpaper in `folder` plays on `screens` with the settings as they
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
