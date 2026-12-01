import * as fs from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { hostCommandExists, hostSpawn } from '../../../utils/host'
import type { IRenderer } from '../renderer.interface'
import type { RenderSession, StartResult } from '../renderer.types'
import {
  BackendProcesses,
  REPLACE_GRACE_MS,
  debugLog,
  imageFileOf,
  imageScalingOf,
  killMatching,
  waitForExit,
} from '../renderer.utils'
import type { AwwwDaemon, ClientRun, DaemonStart } from './awww.types'
import {
  AWWW_CLIENT_TIMEOUT_MS,
  AWWW_COMMAND,
  AWWW_DAEMON_COMMAND,
  AWWW_MISSING_MESSAGE,
  AWWW_OUTPUT_LINES,
  AWWW_QUITTING_MESSAGE,
  AWWW_READY_POLL_MS,
  AWWW_READY_TIMEOUT_MS,
  AWWW_RELEASE_GRACE_MS,
  AWWW_WINDOW_MODE_MESSAGE,
  awwwCacheDir,
  awwwClearArgs,
  awwwDaemonArgs,
  awwwDaemonPattern,
  awwwEnv,
  awwwImgArgs,
  awwwImgHelpArgs,
  awwwImgTakesNoCache,
  awwwUnsupportedMessage,
  missingImgFlags,
  awwwQueryArgs,
  awwwResize,
  screensByCallback,
} from './awww.utils'

/**
 * Shows still images with awww: one `awww-daemon` for every screen, told by the
 * `awww` client what to draw on each (`awww img -o <screen>`), with a fade and
 * animated GIFs. A class: it keeps the daemon, the screens it draws and the
 * screens waiting to be cleared.
 *
 * The daemon puts a surface on every screen when it starts, but it stays empty
 * until the client draws on it. The daemon runs in the app's own namespace,
 * with `--no-cache` and its own cache folder that is emptied before it starts,
 * so it never brings back an image by itself. A screen it stops drawing is
 * cleared to transparent, so a `linux-wallpaperengine` or swaybg on that screen
 * shows. It is started with the first screen and stopped a moment
 * after the last one goes, and on quit. Each screen is its own session.
 * See docs/adr/0013-pick-the-image-renderer.md.
 */
class AwwwRenderer implements IRenderer {
  private static instance: AwwwRenderer | null = null

  readonly kinds = ['image'] as const

  private processes = new BackendProcesses(AWWW_DAEMON_COMMAND)
  private daemon: AwwwDaemon | null = null
  // The daemon being started, which every start waits on
  private launching: Promise<DaemonStart> | null = null
  // A daemon being stopped, which a new one waits for, as it frees the socket
  private stopping: Promise<void> = Promise.resolve()
  // Screens stopped but not cleared yet, so a new image there gets a transition
  private released = new Set<string>()
  private releaseTimer: ReturnType<typeof setTimeout> | null = null
  // Starts running, so the daemon is not stopped under one
  private starting = 0
  private closed = false

  private constructor() {}

  /** The one awww renderer. */
  static getInstance(): AwwwRenderer {
    if (!AwwwRenderer.instance) AwwwRenderer.instance = new AwwwRenderer()
    return AwwwRenderer.instance
  }

  /**
   * Draw `item` on each screen in `screens`, starting the daemon first if it is
   * not running. A daemon that cannot start, as on a desktop without a layer
   * shell, counts as `exited-early`. A screen the client cannot draw on fails
   * the start, and the screens drawn before it are released.
   */
  async start(request: Parameters<IRenderer['start']>[0]): Promise<StartResult> {
    const { screens, item } = request
    if (this.closed) return this.quitting()
    if (screens.length === 0) return { ok: false, reason: 'failed', message: 'No screens given' }
    if (screens.includes(WINDOW_SCREEN)) {
      return { ok: false, reason: 'failed', message: AWWW_WINDOW_MODE_MESSAGE }
    }
    const installed = await Promise.all([AWWW_COMMAND, AWWW_DAEMON_COMMAND].map(hostCommandExists))
    if (!installed.every(Boolean)) {
      return { ok: false, reason: 'missing-backend', message: AWWW_MISSING_MESSAGE }
    }

    const file = await imageFileOf(item.wallpaperId)
    if (file === null) {
      return { ok: false, reason: 'failed', message: 'This image is not in the library' }
    }
    const resize = awwwResize(await imageScalingOf(item.wallpaperId))

    this.starting++
    try {
      // Taken back before the daemon is asked, so a pending clear cannot undo the new image
      for (const screen of screens) this.released.delete(screen)
      const launched = await this.ensureDaemon()
      if (this.closed) return this.quitting()
      if (!launched.ok) {
        return { ok: false, reason: 'exited-early', message: launched.message }
      }

      const drawn: string[] = []
      for (const screen of screens) {
        const args = awwwImgArgs(screen, file, resize, launched.daemon.noCache)
        const addLine = debugLog.open(screen, `${AWWW_COMMAND} ${args.join(' ')}`)
        const run = await this.runClient(args, addLine)
        if (this.closed) return this.quitting()
        if (!run.ok) {
          this.release([...drawn, screen])
          return { ok: false, reason: 'failed', message: run.message ?? 'awww could not draw it' }
        }
        drawn.push(screen)
      }

      const onExit = (lost: readonly string[]) => request.onExit(lost)
      for (const screen of screens) launched.daemon.screens.set(screen, onExit)
      return {
        ok: true,
        sessions: screens.map((screen) => this.session(launched.daemon, screen)),
      }
    } finally {
      this.starting--
    }
  }

  /**
   * Clear what an earlier run left on `screens`. A daemon in the app's
   * namespace that this run did not start is one a crashed run left, so it is
   * stopped. One this run started is told to clear the screens it does not draw.
   */
  async clear({ screens }: Parameters<IRenderer['clear']>[0]): Promise<void> {
    const shown = screens.filter((screen) => screen !== WINDOW_SCREEN)
    if (shown.length === 0) return
    const daemon = this.daemon
    if (!daemon) {
      if (this.launching) return
      if (await killMatching([awwwDaemonPattern()])) await sleep(REPLACE_GRACE_MS)
      return
    }
    const idle = shown.filter((screen) => !daemon.screens.has(screen))
    if (idle.length > 0) await this.runClient(awwwClearArgs(idle))
  }

  /** Stop the daemon and refuse new starts. Synchronous, for app quit. */
  shutdown(): void {
    this.closed = true
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
    this.released.clear()
    this.daemon = null
    this.processes.killAll()
  }

  // ── The daemon ───────────────────────────────────────────────────────────

  private ensureDaemon(): Promise<DaemonStart> {
    if (this.daemon) return Promise.resolve({ ok: true, daemon: this.daemon })
    this.launching ??= this.launch().finally(() => {
      this.launching = null
    })
    return this.launching
  }

  /**
   * Start the daemon and wait until it answers on its socket. A daemon in the
   * app's namespace that a crashed run left is stopped first: what it shows is
   * no longer known. The app's awww cache is emptied, so the daemon finds
   * nothing to bring back. `awww img --help` says whether `img` takes
   * `--no-cache`, which awww 0.12.1 refuses, and an awww whose `img` lacks a
   * flag the app needs is refused before its daemon starts.
   */
  private async launch(): Promise<DaemonStart> {
    await this.stopping
    if (await killMatching([awwwDaemonPattern()])) await sleep(REPLACE_GRACE_MS)
    if (this.closed) return { ok: false, message: AWWW_QUITTING_MESSAGE }
    await fs.rm(awwwCacheDir(), { recursive: true, force: true }).catch((error: unknown) => {
      console.warn(`[awww] emptying ${awwwCacheDir()} failed: ${String(error)}`)
    })
    const help = await this.runClient(awwwImgHelpArgs())
    const missing = help.ok ? missingImgFlags(help.stdout ?? '') : []
    if (missing.length > 0) return { ok: false, message: awwwUnsupportedMessage(missing) }
    const noCache = help.ok && awwwImgTakesNoCache(help.stdout ?? '')
    if (this.closed) return { ok: false, message: AWWW_QUITTING_MESSAGE }

    // Set when the daemon ends, which the wait below watches
    const exit = { ended: false }
    let daemon: AwwwDaemon | undefined
    const proc = this.processes.spawn(awwwDaemonArgs(), {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: awwwEnv(),
      onExit: ({ killed }) => {
        exit.ended = true
        if (daemon) this.lose(daemon, killed)
      },
    })
    daemon = { proc, screens: new Map(), output: [], noCache }
    const { output } = daemon
    proc.stderr?.on('data', (chunk: Buffer) => {
      const lines = chunk
        .toString()
        .split('\n')
        .filter((line) => line.trim())
      output.push(...lines)
      output.splice(0, Math.max(0, output.length - AWWW_OUTPUT_LINES))
    })

    const deadline = Date.now() + AWWW_READY_TIMEOUT_MS
    while (!exit.ended && !this.closed && Date.now() < deadline) {
      if ((await this.runClient(awwwQueryArgs())).ok && !exit.ended) {
        this.daemon = daemon
        return { ok: true, daemon }
      }
      await sleep(AWWW_READY_POLL_MS)
    }
    if (!exit.ended) this.processes.kill(proc)
    if (this.closed) return { ok: false, message: AWWW_QUITTING_MESSAGE }
    const said = output.join('\n')
    return {
      ok: false,
      message: exit.ended
        ? `awww-daemon exited as it started${said ? `: ${said}` : ''}`
        : 'awww-daemon did not answer in time',
    }
  }

  // The daemon died by itself: each start hears once about the screens it still drew
  private lose(daemon: AwwwDaemon, killed: boolean): void {
    if (this.daemon === daemon) this.daemon = null
    const screens = new Map(daemon.screens)
    daemon.screens.clear()
    if (killed || this.closed) return
    for (const [onExit, lost] of screensByCallback(screens)) onExit(lost)
  }

  private async stopDaemon(daemon: AwwwDaemon): Promise<void> {
    if (this.daemon === daemon) this.daemon = null
    this.processes.kill(daemon.proc)
    await waitForExit(daemon.proc)
  }

  // ── Screens ──────────────────────────────────────────────────────────────

  /** The session for one screen. Stopping it releases the screen; a still image has nothing to pause. */
  private session(daemon: AwwwDaemon, screen: string): RenderSession {
    return {
      screens: [screen],
      stop: async () => {
        if (!daemon.screens.delete(screen)) return
        this.release([screen])
      },
      pause: async () => true,
      resume: async () => true,
    }
  }

  /**
   * Clear `screens` after a short grace, unless a start takes them back first,
   * and stop the daemon then if no screen uses it.
   */
  private release(screens: readonly string[]): void {
    for (const screen of screens) this.released.add(screen)
    if (this.closed || this.releaseTimer) return
    this.releaseTimer = setTimeout(() => {
      this.releaseTimer = null
      void this.flush()
    }, AWWW_RELEASE_GRACE_MS)
  }

  private async flush(): Promise<void> {
    const screens = [...this.released]
    this.released.clear()
    const daemon = this.daemon
    if (!daemon || screens.length === 0 || this.closed) return
    if (daemon.screens.size === 0 && this.starting === 0) {
      this.stopping = this.stopDaemon(daemon)
      await this.stopping
      return
    }
    const run = await this.runClient(awwwClearArgs(screens))
    if (!run.ok) console.warn(`[awww] clearing ${screens.join(',')} failed: ${run.message}`)
  }

  // ── The client ───────────────────────────────────────────────────────────

  /**
   * Run `awww` once, never through a shell, with the app's cache folder, and
   * say how it went. Killed after a bounded wait.
   */
  private runClient(args: string[], addLine?: (line: string) => void): Promise<ClientRun> {
    return new Promise((resolve) => {
      const child = hostSpawn(AWWW_COMMAND, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: awwwEnv(),
      })
      const stdout: string[] = []
      const stderr: string[] = []
      const read = (stream: string) => (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n')) {
          if (!line.trim()) continue
          const lines = stream === 'stderr' ? stderr : stdout
          lines.push(line)
          addLine?.(`[${stream}] ${line}`)
        }
      }
      child.stdout?.on('data', read('stdout'))
      child.stderr?.on('data', read('stderr'))
      const timer = setTimeout(() => child.kill('SIGKILL'), AWWW_CLIENT_TIMEOUT_MS)
      child.once('error', (error) => {
        clearTimeout(timer)
        resolve({ ok: false, message: error.message })
      })
      child.once('close', (code, signal) => {
        clearTimeout(timer)
        addLine?.(`[process] Exited with code ${code}${signal ? ` (signal: ${signal})` : ''}`)
        resolve(
          code === 0
            ? { ok: true, stdout: stdout.join('\n') }
            : { ok: false, message: stderr.join('\n') || `awww exited with ${signal ?? code}` },
        )
      })
    })
  }

  private quitting(): StartResult {
    return { ok: false, reason: 'failed', message: AWWW_QUITTING_MESSAGE }
  }
}

export const awwwRenderer = AwwwRenderer.getInstance()
