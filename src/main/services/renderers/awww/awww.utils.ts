import { createHash } from 'node:crypto'
import * as os from 'node:os'
import * as path from 'node:path'
import { AWWW_BACKEND } from '@wallpaperx/contracts/provider'
import type { ScalingOption } from '@wallpaperx/contracts/display'
import { escapeRegExp } from '../../../utils/host'

/** The client that tells the daemon what to draw. */
export const AWWW_COMMAND = AWWW_BACKEND.command

/** The daemon that draws, one for every screen. */
export const AWWW_DAEMON_COMMAND = AWWW_BACKEND.daemon ?? 'awww-daemon'

/**
 * The daemon's namespace: `wallpaperx-` and a short hash of the app's awww
 * cache home (`awwwCacheHome`). It gets its own socket, so a daemon the user
 * runs for their own wallpaper is never reached. It is the same on every launch
 * on one machine, so a daemon a crashed run left is found again, but differs
 * between copies of the app with their own folders (a dev instance, a test
 * run), so none of them stops another's daemon.
 */
export const awwwNamespace = (env: NodeJS.ProcessEnv = process.env): string =>
  `wallpaperx-${createHash('sha256').update(awwwCacheHome(env)).digest('hex').slice(0, 8)}`

/**
 * The `XDG_CACHE_HOME` the app's daemon and client run with, so awww keeps its
 * cache in `<it>/awww/` and never reads or writes the user's own. That folder
 * is emptied before each daemon starts, so the daemon has nothing to bring back.
 */
export const awwwCacheHome = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'linux-wallpaper-engine')

/** The folder awww keeps its cache in under `awwwCacheHome`, emptied before each daemon starts. */
export const awwwCacheDir = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(awwwCacheHome(env), 'awww')

/**
 * Variables awww reads that would change how the app draws: `AWWW_TRANSITION*`
 * and `INVERT_Y` for `img`'s transition, which a user may set for their own
 * awww, and `NOTIFY_SOCKET`, which the daemon would answer as if it were the
 * app's systemd service.
 */
const isUserAwwwVariable = (name: string): boolean =>
  name.startsWith('AWWW_') || name === 'INVERT_Y' || name === 'NOTIFY_SOCKET'

/**
 * The environment the app's daemon and client run with: this one without the
 * user's awww variables, and with the app's own cache home.
 */
export const awwwEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(env).filter(([name]) => !isUserAwwwVariable(name))),
  XDG_CACHE_HOME: awwwCacheHome(env),
})

/** What a start answers once the app is quitting. */
export const AWWW_QUITTING_MESSAGE = 'The app is quitting'

/** What a start answers in window mode: awww draws on screens only. */
export const AWWW_WINDOW_MODE_MESSAGE = 'Still images cannot be shown in window mode'

/** How long the daemon may take to answer on its socket after it starts. */
export const AWWW_READY_TIMEOUT_MS = 3000

/** How often the daemon is asked whether it is up while it starts. */
export const AWWW_READY_POLL_MS = 50

/** How long one `awww` client call may run. A large GIF is decoded before the call returns. */
export const AWWW_CLIENT_TIMEOUT_MS = 30_000

/**
 * How long a stopped screen keeps its image before it is cleared, and the
 * daemon before it is stopped once no screen uses it. A new image on the same
 * screen within it replaces the old one with a transition, and reuses the daemon.
 */
export const AWWW_RELEASE_GRACE_MS = 300

/** How many of the daemon's last lines a failed start quotes. */
export const AWWW_OUTPUT_LINES = 5

/** The colour a released screen is cleared to: fully transparent, so what is under it shows. */
export const AWWW_TRANSPARENT = '00000000'

/** awww's `--resize` for one of the app's scaling options. `crop` fills the screen, as swaybg's `fill`. */
export const awwwResize = (scaling: ScalingOption | undefined): string => {
  switch (scaling) {
    case 'fit':
      return 'fit'
    case 'stretch':
      return 'stretch'
    default:
      return 'crop'
  }
}

/**
 * The daemon's arguments. `--no-cache` and the app's own namespace keep it
 * from bringing back an image on any screen by itself.
 */
export const awwwDaemonArgs = (): string[] => ['--namespace', awwwNamespace(), '--no-cache']

/**
 * The client's arguments to draw `file` on `screen` only, with a fade. With
 * `noCache`, for an awww whose help lists it (`BackendState.accepts`), the
 * client writes no cache entry. awww 0.12.1 refuses it.
 */
export const awwwImgArgs = (
  screen: string,
  file: string,
  resize: string,
  noCache: boolean,
): string[] => [
  'img',
  '--namespace',
  awwwNamespace(),
  '--outputs',
  screen,
  ...(noCache ? ['--no-cache'] : []),
  '--resize',
  resize,
  '--transition-type',
  'fade',
  file,
]

/** The client's arguments to clear `screens` to transparent, so the daemon no longer covers them. */
export const awwwClearArgs = (screens: readonly string[]): string[] => [
  'clear',
  '--namespace',
  awwwNamespace(),
  '--outputs',
  screens.join(','),
  AWWW_TRANSPARENT,
]

/** The client's arguments to ask whether the daemon answers. */
export const awwwQueryArgs = (): string[] => ['query', '--namespace', awwwNamespace()]

/** The command-line pattern of a daemon the app started, in its own namespace and nobody else's. */
export const awwwDaemonPattern = (): string =>
  `^${escapeRegExp(AWWW_DAEMON_COMMAND)} --namespace ${escapeRegExp(awwwNamespace())} `

/**
 * Each callback with the screens it was given, so a daemon that dies tells each
 * start once about all of its screens.
 */
export const screensByCallback = <F>(screens: ReadonlyMap<string, F>): Map<F, string[]> => {
  const grouped = new Map<F, string[]>()
  for (const [screen, callback] of screens) {
    grouped.set(callback, [...(grouped.get(callback) ?? []), screen])
  }
  return grouped
}
