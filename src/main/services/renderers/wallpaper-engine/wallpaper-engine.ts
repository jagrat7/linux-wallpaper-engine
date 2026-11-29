import type { ChildProcess } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  type ApplyWallpaperOptions,
} from '../../../../shared/contracts/wallpaper'
import { hostCommandExists } from '../../../utils/host'
import { compatibilityService } from '../../compatibility'
import { playlistService } from '../../playlists/playlist'
import { settingsService } from '../../settings'
import { storeService } from '../../store'
import type { IRenderer } from '../renderer.interface'
import type { RenderSession, StartResult } from '../renderer.types'
import {
  BackendProcesses,
  REPLACE_GRACE_MS,
  debugLog,
  exitedEarly,
  killMatching,
  pipeOutput,
  waitForExit,
} from '../renderer.utils'
import { engineArgs, probeArgs, screenPattern, wallpaperArgs } from './wallpaper-engine.utils'

const BACKEND = 'linux-wallpaperengine'

// How long a compatibility probe runs before what it wrote counts as its verdict
const PROBE_TIMEOUT_MS = 5000

const QUITTING: StartResult = { ok: false, reason: 'failed', message: 'The app is quitting' }

/** What a compatibility probe saw: everything the backend wrote to stderr, and whether it died by itself. */
export interface ProbeResult {
  stderr: string
  exitedEarly: boolean
}

// A backend that has been spawned but not yet handed out in a session
interface Launch {
  proc: ChildProcess
  /** Call once `start` hands the session out; exits before that are `start`'s to report. */
  handOut(): void
}

/**
 * Shows Wallpaper Engine projects with `linux-wallpaperengine`, one process per
 * start: one for every screen showing the same wallpaper, or one window in
 * window mode (screen `'default'`). Owns the command line, the backend's output
 * and the compatibility check on a running backend. See
 * docs/adr/0002-renderer-owns-the-session.md.
 */
class WallpaperEngineRenderer implements IRenderer {
  private static instance: WallpaperEngineRenderer | null = null

  readonly kinds = ['wallpaper-engine'] as const

  private processes = new BackendProcesses(BACKEND)
  private closed = false

  private constructor() {}

  static getInstance(): WallpaperEngineRenderer {
    if (!WallpaperEngineRenderer.instance) {
      WallpaperEngineRenderer.instance = new WallpaperEngineRenderer()
    }
    return WallpaperEngineRenderer.instance
  }

  /**
   * Start one backend for every screen in `screens`. A wallpaper that dies
   * within a moment counts as `exited-early`; a playlist is not checked.
   * Screen `'default'` is the window-mode screen and gets no `--screen-root`.
   */
  async start(request: Parameters<IRenderer['start']>[0]): Promise<StartResult> {
    const { screens, item } = request
    const onExit = (lost: readonly string[]) => request.onExit(lost)
    if (this.closed) return QUITTING
    if (screens.length === 0) return { ok: false, reason: 'failed', message: 'No screens given' }
    if (!(await hostCommandExists(BACKEND))) {
      return { ok: false, reason: 'missing-backend', message: BACKEND_NOT_INSTALLED_ERROR_MESSAGE }
    }

    let launch: Launch
    try {
      if (item.playlist) {
        const started = await this.launchPlaylist(screens, item.playlist, onExit)
        if (!started.ok) return started.result
        launch = started.launch
      } else {
        launch = await this.launchWallpaper(screens, item.options, onExit)
        if (await exitedEarly(launch.proc))
          return this.closed ? QUITTING : { ok: false, reason: 'exited-early' }
      }
    } catch (error) {
      return {
        ok: false,
        reason: 'failed',
        message: error instanceof Error ? error.message : 'Failed to start the backend',
      }
    }

    // Shutdown killed it while it started
    if (this.closed) return QUITTING
    launch.handOut()
    return { ok: true, sessions: [this.session(launch.proc, screens)] }
  }

  /**
   * Kill, by command line, a backend an earlier run left showing `item` on
   * `screens`. Only for screens no session of this renderer draws: a
   * per-screen backend is found by its `--screen-root`, so a live one on the
   * same screen would die too.
   */
  async clear({ screens, item }: Parameters<IRenderer['clear']>[0]): Promise<void> {
    const patterns = screens.flatMap(
      (screen) =>
        screenPattern(screen, {
          playlist: item.playlist,
          backgroundId: item.options.backgroundId,
        }) ?? [],
    )
    // Give the compositor a moment to drop the killed backend's surface
    if (await killMatching(patterns)) await sleep(REPLACE_GRACE_MS)
  }

  /** Kill every backend and compatibility probe this renderer started, and refuse new ones. */
  shutdown(): void {
    this.closed = true
    this.processes.killAll()
  }

  /**
   * The compatibility scan's way in, not on `IRenderer` since only this backend
   * can be scanned. Runs `wallpaperPath` in a 1×1 window for up to five
   * seconds and hands back what it wrote to stderr. Resolves `undefined` when
   * the app quits during the probe, so a quit marks nothing broken.
   */
  probe(wallpaperPath: string): Promise<ProbeResult | undefined> {
    if (this.closed) return Promise.resolve(undefined)
    const { promise, resolve } = Promise.withResolvers<ProbeResult | undefined>()
    let stderr = ''
    let proc: ChildProcess | undefined
    let settled = false

    const finish = (result: ProbeResult | undefined) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (proc) this.processes.kill(proc)
      resolve(result)
    }
    const timer = setTimeout(() => finish({ stderr, exitedEarly: false }), PROBE_TIMEOUT_MS)

    try {
      proc = this.processes.spawn(probeArgs(wallpaperPath), {
        stdio: ['ignore', 'ignore', 'pipe'],
        onExit: ({ killed }) => finish(killed ? undefined : { stderr, exitedEarly: true }),
      })
    } catch (error) {
      finish({ stderr: error instanceof Error ? error.message : '', exitedEarly: true })
      return promise
    }
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    proc.on('error', () => finish({ stderr, exitedEarly: true }))
    return promise
  }

  // ── Private ────────────────────────────────────────────────────────────

  private async launchWallpaper(
    screens: string[],
    options: ApplyWallpaperOptions,
    onExit: (screens: readonly string[]) => void,
  ): Promise<Launch> {
    const overrides = storeService.wallpaperOverrides.get('overrides')[options.backgroundId] ?? {}
    const assetsDir =
      settingsService.getSetting('assetsDir') ??
      (await playlistService.resolveWallpaperEngineAssetsDir())
    const args = wallpaperArgs(screens, options, engineArgs(options, overrides, assetsDir))
    return this.spawn(screens, args, options.backgroundId, onExit)
  }

  // A playlist's command line comes from the playlist runner, as for the app's own playlist starts
  private async launchPlaylist(
    screens: string[],
    playlist: string,
    onExit: (screens: readonly string[]) => void,
  ): Promise<{ ok: true; launch: Launch } | { ok: false; result: StartResult }> {
    let launch: Launch | undefined
    const result = await playlistService.startProcess(
      playlist,
      screens,
      false,
      async (_keys, args, options) => {
        launch = this.spawn(screens, args, options.backgroundId, onExit)
      },
    )
    if (result.success && launch) return { ok: true, launch }
    if (launch) this.processes.kill(launch.proc)
    const reason =
      result.error === BACKEND_NOT_INSTALLED_ERROR_MESSAGE ? 'missing-backend' : 'failed'
    return { ok: false, result: { ok: false, reason, message: result.error } }
  }

  private spawn(
    screens: string[],
    args: string[],
    backgroundId: string,
    onExit: (screens: readonly string[]) => void,
  ): Launch {
    const addLine = debugLog.open(screens[0], `${BACKEND} ${args.join(' ')}`)
    let handedOut = false
    const proc = this.processes.spawn(args, {
      // stderr is always read, for the compatibility check
      stdio: addLine ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'],
      onExit: ({ killed }) => {
        if (handedOut && !killed && !this.closed) onExit(screens)
      },
    })
    compatibilityService.monitorProcess(proc, backgroundId)
    pipeOutput(proc, addLine)
    return {
      proc,
      handOut: () => {
        handedOut = true
      },
    }
  }

  private session(proc: ChildProcess, screens: string[]): RenderSession {
    return {
      screens: [...screens],
      stop: async () => {
        this.processes.kill(proc)
        await waitForExit(proc)
      },
      pause: () => this.processes.signal('SIGSTOP', proc),
      resume: () => this.processes.signal('SIGCONT', proc),
    }
  }
}

export const wallpaperEngineRenderer = WallpaperEngineRenderer.getInstance()
