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
