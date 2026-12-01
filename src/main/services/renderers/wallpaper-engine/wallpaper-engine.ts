import type { ChildProcess } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  WINDOW_SCREEN,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_ENGINE_BACKEND, type WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import { compatibilityService } from '../../compatibility'
import { playlistService } from '../../playlists/playlist'
import { findWallpapers, folderExists, readLibrary, readOverrides } from '../../providers/provider'
import { settingsService } from '../../settings'
import type { IRenderer } from '../renderer.interface'
import type { RenderSession, StartResult } from '../renderer.types'
import {
  BackendProcesses,
  REPLACE_GRACE_MS,
  checkBackend,
  debugLog,
  exitedEarly,
  killMatching,
  pipeOutput,
  waitForExit,
} from '../renderer.utils'
import {
  engineArgs,
  probeArgs,
  screenPattern,
  startOptions,
  wallpaperArgs,
} from './wallpaper-engine.utils'

const BACKEND = WALLPAPER_ENGINE_BACKEND.command

// How long a compatibility probe runs before what it wrote counts as its verdict
const PROBE_TIMEOUT_MS = 5000

// How long a probe that died waits for the rest of its output, which can still be in the pipe
const PROBE_DRAIN_MS = 1000

const QUITTING_MESSAGE = 'The app is quitting'
const QUITTING: StartResult = { ok: false, reason: 'failed', message: QUITTING_MESSAGE }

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
 * window mode (screen `'default'`). A screen item names its wallpaper by id, so
 * each start finds the folder in the library and builds the command line from
 * the settings and the wallpaper's overrides as they are then. Owns the
 * backend's output and the compatibility check on a running backend. See
 * docs/adr/0002-renderer-owns-the-session.md.
 */
class WallpaperEngineRenderer implements IRenderer {
  private static instance: WallpaperEngineRenderer | null = null

  readonly kinds = ['wallpaper-engine'] as const

  private processes = new BackendProcesses(BACKEND)
  private closed = false

  private constructor() {}

  /** The one renderer for Wallpaper Engine projects. */
  static getInstance(): WallpaperEngineRenderer {
    if (!WallpaperEngineRenderer.instance) {
      WallpaperEngineRenderer.instance = new WallpaperEngineRenderer()
    }
    return WallpaperEngineRenderer.instance
  }

  /**
   * Start one backend for every screen in `screens`. A linux-wallpaperengine
   * that is missing, or too old to take every flag the app passes, is refused
   * first (`missing-backend`, `unusable-backend`). A wallpaper that dies
   * within a moment counts as `exited-early`; a playlist is not checked.
   * Screen `'default'` is the window-mode screen and gets no `--screen-root`.
   * A playlist that is gone shows the wallpaper it started on.
   */
  async start(request: Parameters<IRenderer['start']>[0]): Promise<StartResult> {
    const { screens, item } = request
    const onExit = (lost: readonly string[]) => request.onExit(lost)
    if (this.closed) return QUITTING
    if (screens.length === 0) return { ok: false, reason: 'failed', message: 'No screens given' }
    const { refusal } = await checkBackend(WALLPAPER_ENGINE_BACKEND)
    if (refusal) return refusal

    let launch: Launch
    try {
      const playlist = item.playlistId
        ? await playlistService.getPlaylist({ id: item.playlistId })
        : null
      if (playlist) {
        const started = await this.launchPlaylist(screens, playlist.id, onExit)
        if (!started.ok) return started.result
        launch = started.launch
      } else {
        const folder = await this.folderOf(item.wallpaperId)
        if (folder === null) {
          return { ok: false, reason: 'failed', message: 'This wallpaper is not in the library' }
        }
        launch = await this.launchWallpaper(screens, item.wallpaperId, folder, onExit)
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
    // A window-mode backend is found by the playlist's name or the folder it was started with
    const windowed = screens.includes(WINDOW_SCREEN)
    const playlist =
      windowed && item.playlistId
        ? (await playlistService.getPlaylist({ id: item.playlistId }))?.name
        : undefined
    const backgroundId = windowed ? await this.savedFolder(item.wallpaperId) : null
    const patterns = screens.flatMap(
      (screen) =>
        screenPattern(screen, { playlist, backgroundId: backgroundId ?? undefined }) ?? [],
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
        onExit: ({ killed }) => {
          if (killed) return finish(undefined)
          // 'exit' can come before the last of stderr is read; 'close' comes after it
          const drained = () => finish({ stderr, exitedEarly: true })
          proc?.once('close', drained)
          setTimeout(drained, PROBE_DRAIN_MS)
        },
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

  /** Spawn a backend showing the wallpaper in `folder` on `screens`, with the settings, its overrides and the assets folder. */
  private async launchWallpaper(
    screens: string[],
    wallpaperId: WallpaperKey,
    folder: string,
    onExit: (screens: readonly string[]) => void,
  ): Promise<Launch> {
    const settings = await settingsService.loadSettings()
    const options = startOptions(settings, folder, screens)
    const overrides = await this.overridesOf(wallpaperId)
    const assetsDir =
      settings.assetsDir ?? (await playlistService.resolveWallpaperEngineAssetsDir())
    const args = wallpaperArgs(screens, options, engineArgs(options, overrides, assetsDir))
    return this.spawn(screens, args, wallpaperId, onExit)
  }

  /**
   * The folder wallpaper `wallpaperId` starts from. When the library has none
   * for it, or the saved one is gone, as when the library moved while the app
   * was closed or on the first launch after an import, the library is scanned
   * first. Null when it still has none.
   */
  private async folderOf(wallpaperId: WallpaperKey): Promise<string | null> {
    const saved = await this.savedFolder(wallpaperId)
    if (saved !== null && (await folderExists(saved))) return saved
    // Answers from the scans when the database cannot be read, so a wallpaper still shows then
    const library = await readLibrary({ settled: true }).catch((error: unknown) => {
      console.error(`Scanning the library for ${wallpaperId} failed:`, error)
      return []
    })
    const scanned = library.find(({ provider, id }) => wallpaperKey(provider, id) === wallpaperId)
    return scanned?.path ?? saved
  }

  /** The folder the library saved for `wallpaperId`. Null when it has none or cannot be read. */
  private async savedFolder(wallpaperId: WallpaperKey): Promise<string | null> {
    try {
      return (await findWallpapers([wallpaperId]))[0]?.folder ?? null
    } catch (error) {
      console.error(`Finding the folder of ${wallpaperId} failed:`, error)
      return null
    }
  }

  /** The user's overrides of wallpaper `wallpaperId`. None when that fails, so the wallpaper still shows. */
  private async overridesOf(wallpaperId: WallpaperKey): Promise<WallpaperOverrides> {
    try {
      return await readOverrides(wallpaperId)
    } catch (error) {
      console.error(`Reading the overrides of ${wallpaperId} failed, showing it without:`, error)
      return {}
    }
  }

  /**
   * Spawn a backend running playlist `playlistId` on `screens`. Its command line
   * comes from the playlist runner, as for the app's own playlist starts. The
   * runner draws in one window when window mode is on, so then only screen
   * `'default'` can be asked for; other screens fail rather than name screens it
   * never draws. The compatibility check watches it as the wallpaper the runner
   * starts it on, which an edit of the playlist can have changed since the screen was saved.
   */
  private async launchPlaylist(
    screens: string[],
    playlistId: string,
    onExit: (screens: readonly string[]) => void,
  ): Promise<{ ok: true; launch: Launch } | { ok: false; result: StartResult }> {
    let launch: Launch | undefined
    const result = await playlistService.startProcess(
      playlistId,
      screens,
      async (keys, args, _options, lead) => {
        if (keys.join('\n') !== screens.join('\n')) {
          throw new Error(
            `Window mode is on, so a playlist can only start on screen '${WINDOW_SCREEN}'`,
          )
        }
        launch = this.spawn(screens, args, lead, onExit)
      },
    )
    if (result.success && launch) return { ok: true, launch }
    if (launch) this.processes.kill(launch.proc)
    const reason =
      result.error === BACKEND_NOT_INSTALLED_ERROR_MESSAGE ? 'missing-backend' : 'failed'
    return { ok: false, result: { ok: false, reason, message: result.error } }
  }

  /**
   * Spawn the backend with `args`, wire its output to the debug log and the
   * compatibility check, and hold back `onExit` until `start` hands it out.
   * Throws once the app is quitting, since `shutdown` could no longer kill it.
   */
  private spawn(
    screens: string[],
    args: string[],
    wallpaperId: WallpaperKey,
    onExit: (screens: readonly string[]) => void,
  ): Launch {
    if (this.closed) throw new Error(QUITTING_MESSAGE)
    const addLine = debugLog.open(screens[0], `${BACKEND} ${args.join(' ')}`)
    let handedOut = false
    const proc = this.processes.spawn(args, {
      // stderr is always read, for the compatibility check
      stdio: addLine ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'],
      onExit: ({ killed }) => {
        if (handedOut && !killed && !this.closed) onExit(screens)
      },
    })
    compatibilityService.monitorProcess(proc, wallpaperId)
    pipeOutput(proc, addLine)
    return {
      proc,
      handOut: () => {
        handedOut = true
      },
    }
  }

  /** The session that stops, freezes and resumes `proc`, the backend drawing `screens`. */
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
