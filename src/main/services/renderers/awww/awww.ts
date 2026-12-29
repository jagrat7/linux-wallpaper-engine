import * as fs from 'node:fs/promises'
import { WINDOW_SCREEN } from '@wallpaperx/contracts/wallpaper'
import { AWWW_BACKEND } from '@wallpaperx/contracts/provider'
import {
  ExitedEarly,
  MissingBackend,
  StartFailed,
  type IRenderer,
  type RenderSession,
  type StartError,
} from '@wallpaperx/contracts/renderer'
import { Clock, Deferred, Effect, Exit, Semaphore, type Fiber } from 'effect'
import { hostSpawn } from '../../../utils/host'
import {
  BackendProcesses,
  QUITTING_MESSAGE,
  REPLACE_GRACE_MS,
  backendMissingMessage,
  checkBackend,
  commandExists,
  imageScalingOf,
  killMatching,
  quitting,
  wallpaperPathOf,
} from '../renderer.utils'
import type { OnExit, RendererDeps } from '../renderer.types'
import type { AwwwDaemon, ClientRun, DaemonStart } from './awww.types'
import {
  AWWW_CLIENT_TIMEOUT_MS,
  AWWW_COMMAND,
  AWWW_DAEMON_COMMAND,
  AWWW_OUTPUT_LINES,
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
export class AwwwRenderer implements IRenderer {
  readonly kinds = ['image'] as const

  private processes = new BackendProcesses(AWWW_DAEMON_COMMAND)
  private daemon: AwwwDaemon | null = null
  // One permit: the daemon starts or stops one at a time, so a new one waits
  // for the old one to free its socket, and two starts launch one daemon
  private daemonLock = Semaphore.makeUnsafe(1)
  // Starts waiting for the daemon to launch, while `clear` leaves its namespace alone
  private launching = 0
  // Screens stopped but not cleared yet, so a new image there gets a transition
  private released = new Set<string>()
  // The fiber that clears them once the grace is over
  private releaseFiber: Fiber.Fiber<void> | null = null
  // Starts running, so the daemon is not stopped under one
  private starting = 0
  private closed = false

  /** `deps` holds the services it reads, from the renderer service's layer. */
  constructor(private readonly deps: RendererDeps) {}

  /**
   * Draw `item` on each screen in `screens`, starting the daemon first if it is
   * not running. A daemon that cannot start, as on a desktop without a layer
   * shell, is `ExitedEarly`. A screen the client cannot draw on fails
   * the start, and every screen shows what it did before.
   */
  readonly start = Effect.fnUntraced(function* (
    this: AwwwRenderer,
    request: Parameters<IRenderer['start']>[0],
  ): Effect.fn.Return<RenderSession[], StartError> {
    const { screens, item } = request
    if (this.closed) return yield* quitting()
    if (screens.length === 0) return yield* new StartFailed({ message: 'No screens given' })
    if (screens.includes(WINDOW_SCREEN)) {
      return yield* new StartFailed({ message: AWWW_WINDOW_MODE_MESSAGE })
    }
    // Not on PATH, or an awww whose `img --help` lacks a flag the renderer passes
    const state = yield* checkBackend(this.deps, AWWW_BACKEND)
    if (!(yield* commandExists(AWWW_DAEMON_COMMAND))) {
      return yield* new MissingBackend({ message: backendMissingMessage(AWWW_BACKEND) })
    }
    const noCache = state?.accepts?.includes('--no-cache') ?? false

    const file = yield* wallpaperPathOf(this.deps, item.wallpaperId)
    if (file === null) {
      return yield* new StartFailed({ message: 'This image is not in the library' })
    }
    const resize = awwwResize(yield* imageScalingOf(this.deps, item))

    const onExit = (lost: readonly string[]) => request.onExit(lost)
    this.starting++
    return yield* this.draw(screens, file, resize, noCache, onExit).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.starting--
        }),
      ),
    )
  })

  /**
   * Clear what an earlier run left on `screens`. A daemon in the app's
   * namespace that this run did not start is one a crashed run left, so it is
   * stopped. One this run started is told to clear the screens it does not draw.
   */
  readonly clear = Effect.fnUntraced(function* (
    this: AwwwRenderer,
    { screens }: Parameters<IRenderer['clear']>[0],
  ) {
    const shown = screens.filter((screen) => screen !== WINDOW_SCREEN)
    if (shown.length === 0) return
    const daemon = this.daemon
    if (!daemon) {
      if (this.launching > 0) return
      if (yield* killMatching([awwwDaemonPattern()])) yield* Effect.sleep(REPLACE_GRACE_MS)
      return
    }
    const idle = shown.filter((screen) => !daemon.screens.has(screen))
    if (idle.length > 0) yield* this.runClient(awwwClearArgs(idle))
  })

  /** Stop the daemon and refuse new starts. Synchronous, for app quit. */
  shutdown(): void {
    this.closed = true
    this.releaseFiber?.interruptUnsafe()
    this.releaseFiber = null
    this.released.clear()
    this.daemon = null
    this.processes.killAll()
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  /** Draw `file` on each of `screens`, one client call each, on the running daemon. */
  private readonly draw = Effect.fnUntraced(function* (
    this: AwwwRenderer,
    screens: string[],
    file: string,
    resize: string,
    noCache: boolean,
    onExit: OnExit,
  ): Effect.fn.Return<RenderSession[], StartError> {
    // Taken back before the daemon is asked, so a pending clear cannot undo the new image
    for (const screen of screens) this.released.delete(screen)
    const launched = yield* this.ensureDaemon()
    if (this.closed) return yield* quitting()
    if (!launched.ok) return yield* new ExitedEarly({ message: launched.message })

    const { daemon } = launched
    const drawn = new Map<string, string[]>()
    for (const screen of screens) {
      const args = awwwImgArgs(screen, file, resize, noCache)
      const addLine = this.deps.debugLog.open(screen, `${AWWW_COMMAND} ${args.join(' ')}`)
      const run = yield* this.runClient(args, addLine)
      if (this.closed) return yield* quitting()
      if (!run.ok) {
        // `awww` changes nothing on the screen it fails on
        for (const changed of drawn.keys()) {
          const before = daemon.screens.has(changed) && daemon.drawn.get(changed)
          if (before) yield* this.runClient(before)
        }
        yield* this.release([...drawn.keys(), screen].filter((each) => !daemon.screens.has(each)))
        return yield* new StartFailed({ message: run.message ?? 'awww could not draw it' })
      }
      drawn.set(screen, args)
    }

    for (const [screen, args] of drawn) {
      daemon.screens.set(screen, onExit)
      daemon.drawn.set(screen, args)
    }
    return screens.map((screen) => this.session(daemon, screen, onExit))
  })

  // ── The daemon ───────────────────────────────────────────────────────────

  /** The running daemon, launched first when there is none. */
  private ensureDaemon(): Effect.Effect<DaemonStart> {
    return Effect.suspend((): Effect.Effect<DaemonStart> => {
      if (this.daemon) return Effect.succeed({ ok: true, daemon: this.daemon })
      this.launching++
      // Under the lock, a daemon another start launched meanwhile is the one to use
      const launched = Effect.suspend((): Effect.Effect<DaemonStart> =>
        this.daemon ? Effect.succeed({ ok: true, daemon: this.daemon }) : this.launch(),
      )
      return this.daemonLock.withPermit(launched).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.launching--
          }),
        ),
      )
    })
  }

  /**
   * Start the daemon and wait until it answers on its socket. A daemon in the
   * app's namespace that a crashed run left is stopped first: what it shows is
   * no longer known. The app's awww cache is emptied, so the daemon finds
   * nothing to bring back.
   */
  private readonly launch = Effect.fnUntraced(function* (
    this: AwwwRenderer,
  ): Effect.fn.Return<DaemonStart> {
    if (yield* killMatching([awwwDaemonPattern()])) yield* Effect.sleep(REPLACE_GRACE_MS)
    if (this.closed) return { ok: false, message: QUITTING_MESSAGE }
    yield* Effect.tryPromise({
      try: () => fs.rm(awwwCacheDir(), { recursive: true, force: true }),
      catch: String,
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`[awww] emptying ${awwwCacheDir()} failed: ${error}`),
      ),
    )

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
    daemon = { proc, screens: new Map(), drawn: new Map(), output: [] }
    const { output } = daemon
    proc.stderr?.on('data', (chunk: Buffer) => {
      const lines = chunk
        .toString()
        .split('\n')
        .filter((line) => line.trim())
      output.push(...lines)
      output.splice(0, Math.max(0, output.length - AWWW_OUTPUT_LINES))
    })

    const deadline = (yield* Clock.currentTimeMillis) + AWWW_READY_TIMEOUT_MS
    while (!exit.ended && !this.closed && (yield* Clock.currentTimeMillis) < deadline) {
      if ((yield* this.runClient(awwwQueryArgs())).ok && !exit.ended) {
        this.daemon = daemon
        return { ok: true, daemon }
      }
      yield* Effect.sleep(AWWW_READY_POLL_MS)
    }
    if (!exit.ended) this.processes.kill(proc)
    if (this.closed) return { ok: false, message: QUITTING_MESSAGE }
    const said = output.join('\n')
    return {
      ok: false,
      message: exit.ended
        ? `awww-daemon exited as it started${said ? `: ${said}` : ''}`
        : 'awww-daemon did not answer in time',
    }
  })

  // The daemon died by itself: each start hears once about the screens it still drew
  private lose(daemon: AwwwDaemon, killed: boolean): void {
    if (this.daemon === daemon) this.daemon = null
    const screens = new Map(daemon.screens)
    daemon.screens.clear()
    if (killed || this.closed) return
    for (const [onExit, lost] of screensByCallback(screens)) onExit(lost)
  }

  /** Stop `daemon` and wait for it to exit, under the lock, so a new one waits for its socket. */
  private stopDaemon(daemon: AwwwDaemon): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.daemon === daemon) this.daemon = null
      return this.daemonLock.withPermit(this.processes.stop(daemon.proc))
    })
  }

  // ── Screens ──────────────────────────────────────────────────────────────

  /**
   * The session for one screen. Stopping it releases the screen, unless a later
   * start drew on it, which `onExit` tells apart; a still image has nothing to pause.
   */
  private session(daemon: AwwwDaemon, screen: string, onExit: OnExit): RenderSession {
    return {
      screens: [screen],
      stop: Effect.suspend(() => {
        if (daemon.screens.get(screen) !== onExit) return Effect.void
        daemon.screens.delete(screen)
        return this.release([screen])
      }),
      pause: Effect.succeed(true),
      resume: Effect.succeed(true),
    }
  }

  /**
   * Clear `screens` after a short grace, unless a start takes them back first,
   * and stop the daemon then if no screen uses it. The grace runs in a fiber of
   * the renderer service's own, so the caller does not wait for it.
   */
  private release(screens: readonly string[]): Effect.Effect<void> {
    return Effect.suspend(() => {
      for (const screen of screens) this.released.add(screen)
      if (this.closed || this.releaseFiber) return Effect.void
      const flush = Effect.suspend(() => {
        this.releaseFiber = null
        return this.flush()
      })
      return Effect.sleep(AWWW_RELEASE_GRACE_MS).pipe(
        Effect.andThen(flush),
        Effect.forkIn(this.deps.scope),
        Effect.map((fiber) => {
          this.releaseFiber = fiber
        }),
      )
    })
  }

  private readonly flush = Effect.fnUntraced(function* (this: AwwwRenderer) {
    const screens = [...this.released]
    this.released.clear()
    const daemon = this.daemon
    if (!daemon || screens.length === 0 || this.closed) return
    if (daemon.screens.size === 0 && this.starting === 0) {
      yield* this.stopDaemon(daemon)
      return
    }
    const run = yield* this.runClient(awwwClearArgs(screens))
    if (!run.ok) {
      yield* Effect.logWarning(`[awww] clearing ${screens.join(',')} failed: ${run.message}`)
    }
  })

  // ── The client ───────────────────────────────────────────────────────────

  /**
   * Run `awww` once, never through a shell, with the app's cache folder, and
   * say how it went. Killed after a bounded wait, or when its caller is
   * interrupted, so it never outlives the call.
   */
  private runClient(args: string[], addLine?: (line: string) => void): Effect.Effect<ClientRun> {
    return Effect.suspend(() => {
      // Set up as it spawns, so how it ends is never missed
      const done = Deferred.makeUnsafe<ClientRun>()
      const child = hostSpawn(AWWW_COMMAND, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: awwwEnv(),
      })
      const stderr: string[] = []
      const read = (stream: string) => (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n')) {
          if (!line.trim()) continue
          if (stream === 'stderr') stderr.push(line)
          addLine?.(`[${stream}] ${line}`)
        }
      }
      child.stdout?.on('data', read('stdout'))
      child.stderr?.on('data', read('stderr'))
      child.once('error', (error) => {
        Deferred.doneUnsafe(done, Exit.succeed({ ok: false, message: error.message }))
      })
      child.once('close', (code, signal) => {
        addLine?.(`[process] Exited with code ${code}${signal ? ` (signal: ${signal})` : ''}`)
        Deferred.doneUnsafe(
          done,
          Exit.succeed(
            code === 0
              ? { ok: true }
              : { ok: false, message: stderr.join('\n') || `awww exited with ${signal ?? code}` },
          ),
        )
      })

      const kill = Effect.sync(() => {
        child.kill('SIGKILL')
      })
      return Deferred.await(done).pipe(
        // Its 'close' after the kill says how it went
        Effect.timeoutOrElse({
          duration: AWWW_CLIENT_TIMEOUT_MS,
          orElse: () => kill.pipe(Effect.andThen(Deferred.await(done))),
        }),
        Effect.onInterrupt(() => kill),
      )
    })
  }
}
