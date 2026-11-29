import type { ApplyWallpaperOptions, WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'
import { escapeRegExp } from '../../../utils/host'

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
 * The command-line patterns of a backend drawing on `screen`. A real screen is
 * found by its `--screen-root`. The window-mode `'default'` screen has none, so
 * it is found by the wallpaper it shows, and by `--playlist`: this app no
 * longer starts one, so a windowed `--playlist` backend is one a release before
 * native playlists left running, which a crash could leave under any name.
 */
export const screenPatterns = (
  screen: string,
  { backgroundId }: { backgroundId?: string },
): string[] => {
  if (screen !== WINDOW_SCREEN) return [backendArgPattern('--screen-root', screen)]
  return [
    ...(backgroundId ? [windowedPattern('--bg', backgroundId)] : []),
    OLD_WINDOWED_PLAYLIST_PATTERN,
  ]
}

/** A windowed `linux-wallpaperengine --playlist <name>`, as releases before native playlists started one. */
export const OLD_WINDOWED_PLAYLIST_PATTERN =
  'linux-wallpaperengine[^ ]* (--window [^ ]+ )?--playlist [^ ]+'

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
