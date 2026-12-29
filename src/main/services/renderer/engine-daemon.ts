import { EventEmitter } from 'node:events'
import * as fs from 'node:fs/promises'
import { createConnection, type Socket } from 'node:net'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { ENGINE } from '@wallpaperx/contracts/engine'
import { EngineUnavailable, StartFailed, type RenderSession } from '@wallpaperx/contracts/renderer'
import { KIND_CAPABILITIES, type ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { Clock, Deferred, Effect, Exit, Semaphore } from 'effect'
import {
  BackendProcesses,
  REPLACE_GRACE_MS,
  killMatching,
  pipeOutput,
  quitting,
} from './renderer.utils'
import type { OnExit, RendererDeps } from './renderer.types'
import type {
  DaemonLine,
  DaemonReply,
  DaemonScreen,
  DaemonSettings,
  RunningDaemon,
  ShowArgs,
} from './engine.types'
import {
  DAEMON_COMMAND_TIMEOUT_MS,
  DAEMON_COVERED_TIMEOUT_MS,
  DAEMON_CRASH_WINDOW_MS,
  DAEMON_READY_POLL_MS,
  DAEMON_READY_TIMEOUT_MS,
  DAEMON_TRANSITION_MS,
  daemonArgs,
  daemonPattern,
  daemonSavedState,
  daemonSocket,
  daemonStateHome,
  formerAwwwPattern,
  liveChanges,
} from './engine.utils'

/** What the compatibility check listens to while one wallpaper loads in the shared daemon. */
class LoadOutput extends EventEmitter {
  readonly stderr = new PassThrough()
}

/**
 * The one `lovely --daemon` that draws every screen, told what
 * to show over its socket. It switches a screen without the desktop showing in
 * between, keeps the old wallpaper when the new one cannot load, and changes
 * volume and the like while the wallpaper plays on. Started with the first
 * screen and stopped after the last. When it dies it is started once more and
 * shown everything again. Each screen is its own session.
 * See docs/adr/0018-one-engine-for-every-screen.md.
 */
export class EngineDaemon {
  private processes = new BackendProcesses()
  private running: RunningDaemon | null = null
  private screens = new Map<string, DaemonScreen>()
  // One permit: starting, stopping and showing happen one at a time
  private lock = Semaphore.makeUnsafe(1)
  private nextId = 1
  private lastCrash = -Infinity
  // Where the output goes: the debug log and the check of the wallpaper loading now
  private addLine: ((line: string) => void) | undefined
  private loading: LoadOutput | undefined
  private closed = false

  constructor(private readonly deps: Pick<RendererDeps, 'compatibility' | 'debugLog' | 'fork'>) {}

  /**
   * Show a wallpaper on `screens`, starting the daemon first if needed. A screen
   * that shows it already, loaded the same way, only gets what changed. Fails
   * with `EngineUnavailable` when the daemon cannot start.
   */
  readonly show = Effect.fnUntraced(function* (
    this: EngineDaemon,
    request: {
      screens: string[]
      item: ScreenItem
      args: ShowArgs
      settings: DaemonSettings
      onExit: OnExit
    },
  ): Effect.fn.Return<RenderSession[], StartFailed | EngineUnavailable> {
    const { screens, item, args, settings, onExit } = request
    return yield* this.lock.withPermit(
      Effect.gen({ self: this }, function* () {
        yield* this.ensure(settings)
        const reload: string[] = []
        for (const screen of screens) {
          const shown = this.screens.get(screen)
          const changes = shown && liveChanges(shown.args, args)
          if (!changes) {
            reload.push(screen)
            continue
          }
          for (const change of changes) {
            yield* this.command(change.cmd, { ...change.args, screens: [screen] })
          }
        }
        if (reload.length > 0) {
          yield* this.load(reload, item, args).pipe(
            // Nothing else to draw, so the daemon goes too
            Effect.tapError(() => (this.screens.size === 0 ? this.stop : Effect.void)),
          )
        }
        // Another renderer may draw there, and is stopped once this answers
        const fresh = reload.filter((screen) => !this.screens.has(screen))
        if (fresh.length > 0) yield* this.untilCovered(fresh)
        const paused = screens.filter((screen) => this.screens.get(screen)?.paused)
        if (paused.length > 0) yield* this.command('resume', { screens: paused })
        for (const screen of screens) {
          this.screens.set(screen, { item, args, paused: false, onExit })
        }
        return screens.map((screen) => this.session(screen, onExit))
      }),
    )
  })

  /** Stop a daemon that a crashed run of the app left. Does nothing while this one runs. */
  readonly clear = Effect.suspend(() =>
    this.lock.withPermit(Effect.suspend(() => (this.running ? Effect.void : this.killLeftover))),
  )

  /** Stop the daemon and refuse new work. Synchronous, for app quit. */
  shutdown(): void {
    this.closed = true
    this.running = null
    this.processes.killAll()
  }

  // ── Screens ──────────────────────────────────────────────────────────────

  /** Load a wallpaper on `screens`. When it cannot load, they keep what they show. */
  private readonly load = Effect.fnUntraced(function* (
    this: EngineDaemon,
    screens: readonly string[],
    item: ScreenItem,
    args: ShowArgs,
  ) {
    const type = this.running?.settings.transition ?? 'none'
    const sent = { ...args, screens, transition: { type, duration_ms: DAEMON_TRANSITION_MS } }
    this.addLine = this.deps.debugLog.open(
      screens[0],
      `${ENGINE.command} show ${JSON.stringify(sent)}`,
    )
    const output = new LoadOutput()
    if (KIND_CAPABILITIES[item.kind].compatibility) {
      this.deps.compatibility.monitorProcess(output, item.wallpaperId)
    }
    this.loading = output
    const reply = yield* this.command('show', sent).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          this.loading = undefined
        }),
      ),
    )
    if (reply.ok) return
    output.stderr.write(`${reply.error}\n`)
    output.emit('exit', 1, null)
    if (this.closed) return yield* quitting()
    return yield* new StartFailed({ message: reply.error })
  })

  /** Wait until `screens` have a picture on them. One that is not connected never gets any. */
  private readonly untilCovered = Effect.fnUntraced(function* (
    this: EngineDaemon,
    screens: readonly string[],
  ) {
    const deadline = (yield* Clock.currentTimeMillis) + DAEMON_COVERED_TIMEOUT_MS
    while ((yield* Clock.currentTimeMillis) < deadline) {
      const reply = yield* this.command('status', {})
      if (!reply.ok) return
      const bare = screens.some((screen) => {
        const state = reply.result?.screens?.[screen]
        return state?.connected === true && state.covered === false
      })
      if (!bare) return
      yield* Effect.sleep(DAEMON_READY_POLL_MS)
    }
  })

  /** The session of one screen, until a later `show` takes the screen over. */
  private session(screen: string, onExit: OnExit): RenderSession {
    const mine = () => this.screens.get(screen)?.onExit === onExit
    const setPaused = (paused: boolean) =>
      this.lock.withPermit(
        Effect.gen({ self: this }, function* () {
          const shown = this.screens.get(screen)
          if (!shown || !mine()) return false
          const { ok } = yield* this.command(paused ? 'pause' : 'resume', { screens: [screen] })
          if (ok) shown.paused = paused
          return ok
        }),
      )
    return {
      screens: [screen],
      stop: this.lock.withPermit(
        Effect.gen({ self: this }, function* () {
          if (!mine()) return
          this.screens.delete(screen)
          if (this.screens.size === 0) yield* this.stop
          else yield* this.command('clear', { screens: [screen] })
        }),
      ),
      pause: setPaused(true),
      resume: setPaused(false),
    }
  }

  // ── The daemon ───────────────────────────────────────────────────────────

  /** The daemon running with `settings`. Only another assets folder needs a new one. */
  private readonly ensure = Effect.fnUntraced(function* (
    this: EngineDaemon,
    settings: DaemonSettings,
  ) {
    if (this.closed) return yield* quitting()
    const running = this.running
    if (!running) return yield* this.launch(settings)
    const now = running.settings
    if (now.assetsDir !== settings.assetsDir) {
      yield* this.stop
      yield* this.launch(settings)
      yield* this.showAgain
      return
    }
    if (now.fps !== settings.fps) yield* this.command('set-fps', { fps: settings.fps })
    if (now.automute !== settings.automute) {
      yield* this.command('set-automute', { enabled: settings.automute })
    }
    if (now.fullscreen !== settings.fullscreen) {
      yield* this.command('set-fullscreen', { behavior: settings.fullscreen })
    }
    running.settings = settings
  })

  // The awww daemon of an earlier version covers screens too
  private readonly killLeftover = Effect.suspend(() =>
    killMatching([daemonPattern(), formerAwwwPattern()]),
  ).pipe(Effect.flatMap((killed) => (killed ? Effect.sleep(REPLACE_GRACE_MS) : Effect.void)))

  /** Start the daemon with nothing on any screen, and connect to it. */
  private readonly launch = Effect.fnUntraced(function* (
    this: EngineDaemon,
    settings: DaemonSettings,
  ): Effect.fn.Return<void, EngineUnavailable | StartFailed> {
    yield* this.killLeftover
    yield* Effect.promise(() =>
      Promise.all([
        fs.rm(daemonSavedState(), { recursive: true, force: true }),
        fs.rm(daemonSocket(), { force: true }),
      ]).catch(() => undefined),
    )
    if (this.closed) return yield* quitting()

    let ended = false
    // What it said last, which is why when it could not start
    let said: string | undefined
    const proc = this.processes.spawn(daemonArgs(settings), {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, XDG_STATE_HOME: daemonStateHome() },
      onExit: () => {
        ended = true
        if (this.running?.proc === proc) this.lose(this.running)
      },
    })
    proc.on('error', (error) => {
      said = error.message
    })
    proc.stderr?.on('data', (chunk: Buffer) => {
      if (!this.running) said = chunk.toString().trim().split('\n').at(-1) || said
    })
    pipeOutput(proc, (line) => this.addLine?.(line))
    proc.stderr?.on('data', (chunk: Buffer) => this.loading?.stderr.write(chunk))

    const startedAt = yield* Clock.currentTimeMillis
    while (!ended && !this.closed) {
      const socket = yield* connect(daemonSocket())
      if (socket && !ended) {
        this.attach({ proc, socket, settings, startedAt, pending: new Map() })
        return
      }
      if ((yield* Clock.currentTimeMillis) - startedAt > DAEMON_READY_TIMEOUT_MS) break
      yield* Effect.sleep(DAEMON_READY_POLL_MS)
    }
    this.processes.kill(proc)
    if (this.closed) return yield* quitting()
    return yield* new EngineUnavailable({
      message: ended
        ? `${ENGINE.label} could not start${said ? `: ${said}` : ''}`
        : `${ENGINE.label} did not answer in time`,
    })
  })

  private attach(running: RunningDaemon): void {
    this.running = running
    const { proc, socket, pending } = running
    socket.unref()
    const lines = createInterface({ input: socket })
    // It passes the socket's errors on, and `close` below handles them
    lines.on('error', () => undefined)
    lines.on('line', (text) => {
      const line = parseLine(text)
      const waiting = line?.id === undefined ? undefined : pending.get(line.id)
      if (!line || !waiting || line.status === 'accepted') return
      Deferred.doneUnsafe(
        waiting,
        Exit.succeed<DaemonReply>(
          line.ok
            ? { ok: true, result: line.result }
            : { ok: false, error: line.error ?? 'It could not be shown' },
        ),
      )
    })
    socket.on('error', () => undefined)
    // Without its connection the daemon cannot be told anything, so it is replaced
    socket.on('close', () => {
      if (this.running === running) this.processes.kill(proc)
    })
  }

  private readonly stop = Effect.suspend(() => {
    const running = this.running
    if (!running) return Effect.void
    this.running = null
    running.socket.destroy()
    return this.processes.stop(running.proc)
  })

  /** The daemon died. Start it once more and show everything again, unless it did so a moment ago. */
  private lose(running: RunningDaemon): void {
    this.running = null
    // A wallpaper that crashes it as it loads is the cause, and is not shown again
    const crashedLoading = this.loading !== undefined
    for (const waiting of running.pending.values()) {
      Deferred.doneUnsafe(
        waiting,
        Exit.succeed<DaemonReply>({ ok: false, error: `${ENGINE.command} crashed` }),
      )
    }
    if (this.closed || this.screens.size === 0) return
    const recover = Effect.gen({ self: this }, function* () {
      // A `show` that was waiting may have started it already, for its own screens only
      if (this.closed || this.screens.size === 0) return
      const now = yield* Clock.currentTimeMillis
      const again = !crashedLoading && now - this.lastCrash < DAEMON_CRASH_WINDOW_MS
      if (!crashedLoading) this.lastCrash = now
      yield* Effect.logWarning(
        `[renderer] ${ENGINE.command} crashed${again ? ' again, so it stays off' : ', starting it again'}`,
      )
      if (again) return this.forget([...this.screens.keys()])
      if (!this.running) yield* this.launch(running.settings)
      yield* this.showAgain
    }).pipe(Effect.catch(() => Effect.sync(() => this.forget([...this.screens.keys()]))))
    this.deps.fork(this.lock.withPermit(recover))
  }

  /** Put back what every screen showed, on a daemon that has just started. */
  private readonly showAgain = Effect.gen({ self: this }, function* () {
    const groups = new Map<string, string[]>()
    for (const [screen, { args }] of this.screens) {
      const key = JSON.stringify(args)
      groups.set(key, [...(groups.get(key) ?? []), screen])
    }
    for (const screens of groups.values()) {
      const shown = this.screens.get(screens[0])
      if (!shown) continue
      // One of them crashed it, so the next recovery shows the rest
      if (!this.running) return
      yield* this.load(screens, shown.item, shown.args).pipe(
        Effect.catch(() => Effect.sync(() => this.forget(screens))),
      )
      const paused = screens.filter((screen) => this.screens.get(screen)?.paused)
      if (paused.length > 0) yield* this.command('pause', { screens: paused })
    }
  })

  /** Give up on `screens`, telling each start about its own. */
  private forget(screens: readonly string[]): void {
    for (const screen of screens) {
      const shown = this.screens.get(screen)
      this.screens.delete(screen)
      shown?.onExit([screen])
    }
  }

  /** Send one command and wait for its answer. */
  private command(cmd: string, args: Record<string, unknown>): Effect.Effect<DaemonReply> {
    return Effect.suspend(() => {
      const running = this.running
      if (!running)
        return Effect.succeed<DaemonReply>({ ok: false, error: `${ENGINE.command} stopped` })
      const id = this.nextId++
      const answer = Deferred.makeUnsafe<DaemonReply>()
      running.pending.set(id, answer)
      running.socket.write(`${JSON.stringify({ id, cmd, args })}\n`)
      return Deferred.await(answer).pipe(
        Effect.timeoutOrElse({
          duration: DAEMON_COMMAND_TIMEOUT_MS,
          orElse: () =>
            Effect.succeed<DaemonReply>({ ok: false, error: `${ENGINE.command} did not answer` }),
        }),
        Effect.ensuring(Effect.sync(() => running.pending.delete(id))),
      )
    })
  }
}

/** A connection to the socket at `path`, or undefined when nothing listens there yet. */
const connect = (path: string): Effect.Effect<Socket | undefined> =>
  Effect.callback<Socket | undefined>((resume) => {
    const socket = createConnection(path)
    socket.once('connect', () => resume(Effect.succeed(socket)))
    socket.once('error', () => resume(Effect.succeed(undefined)))
  })

const parseLine = (text: string): DaemonLine | undefined => {
  try {
    const line: unknown = JSON.parse(text)
    return typeof line === 'object' && line !== null ? line : undefined
  } catch {
    return undefined
  }
}
