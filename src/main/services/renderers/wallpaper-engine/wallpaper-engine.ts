import type { ChildProcess } from 'node:child_process'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  WINDOW_SCREEN,
  type ScreenItem,
} from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_ENGINE_BACKEND, type WallpaperKey } from '@wallpaperx/contracts/provider'
import { Deferred, Effect, Exit, Option, type Scope } from 'effect'
import {
  ExitedEarly,
  MissingBackend,
  StartFailed,
  type IRenderer,
  type ProbeResult,
  type RenderSession,
  type StartError,
} from '@wallpaperx/contracts/renderer'
import {
  BackendProcesses,
  QUITTING_MESSAGE,
  REPLACE_GRACE_MS,
  checkBackend,
  exitedEarly,
  killMatching,
  overridesOf,
  pipeOutput,
  quitting,
  savedPathOf,
  wallpaperPathOf,
} from '../renderer.utils'
import type { Launch, OnExit, RendererDeps } from '../renderer.types'
import {
  BACKEND,
  PROBE_DRAIN_MS,
  PROBE_TIMEOUT_MS,
  engineArgs,
  probeArgs,
  screenPattern,
  startOptions,
  wallpaperArgs,
} from './wallpaper-engine.utils'

/**
 * Shows Wallpaper Engine projects with `linux-wallpaperengine`, one process per
 * start: one for every screen showing the same wallpaper, or one window in
 * window mode (screen `'default'`). A screen item names its wallpaper by id, so
 * each start finds the folder in the library and builds the command line from
 * the settings and the wallpaper's overrides as they are then. Owns the
 * backend's output and the compatibility check on a running backend. See
 * docs/adr/0002-renderer-owns-the-session.md.
 */
export class WallpaperEngineRenderer implements IRenderer {
  readonly kinds = ['wallpaper-engine'] as const

  private processes = new BackendProcesses(BACKEND)
  private closed = false

  /** `deps` holds the services it reads, from the renderer service's layer. */
  constructor(private readonly deps: RendererDeps) {}

  /**
   * Start one backend for every screen in `screens`. A linux-wallpaperengine
   * that is missing, or too old to take every flag the app passes, is refused
   * first (`MissingBackend`, `UnusableBackend`). A wallpaper that dies
   * within a moment is `ExitedEarly`; a playlist is not checked.
   * Screen `'default'` is the window-mode screen and gets no `--screen-root`.
   * A playlist that is gone shows the wallpaper it started on.
   */
  readonly start = Effect.fnUntraced(function* (
    this: WallpaperEngineRenderer,
    request: Parameters<IRenderer['start']>[0],
  ): Effect.fn.Return<RenderSession[], StartError, Scope.Scope> {
    const { screens, item } = request
    const onExit = (lost: readonly string[]) => request.onExit(lost)
    if (this.closed) return yield* quitting()
    if (screens.length === 0) return yield* new StartFailed({ message: 'No screens given' })
    yield* checkBackend(this.deps, WALLPAPER_ENGINE_BACKEND)

    const launch = yield* this.launch(screens, item, onExit)
    // Shutdown killed it while it started
    if (this.closed) return yield* quitting()
    launch.handOut()
    return [this.session(launch.proc, screens)]
  }, Effect.scoped)

  /**
   * Kill, by command line, a backend an earlier run left showing `item` on
   * `screens`. Only for screens no session of this renderer draws: a
   * per-screen backend is found by its `--screen-root`, so a live one on the
   * same screen would die too.
   */
  readonly clear = Effect.fnUntraced(function* (
    this: WallpaperEngineRenderer,
    { screens, item }: Parameters<IRenderer['clear']>[0],
  ) {
    // A window-mode backend is found by the playlist's name or the folder it was started with
    const windowed = screens.includes(WINDOW_SCREEN)
    const playlist =
      windowed && item.playlistId
        ? (yield* this.deps.playlist.getPlaylist({ id: item.playlistId }))?.name
        : undefined
    const backgroundId = windowed ? yield* savedPathOf(this.deps, item.wallpaperId) : null
    const patterns = screens.flatMap(
      (screen) =>
        screenPattern(screen, { playlist, backgroundId: backgroundId ?? undefined }) ?? [],
    )
    // Give the compositor a moment to drop the killed backend's surface
    if (yield* killMatching(patterns)) yield* Effect.sleep(REPLACE_GRACE_MS)
  })

  /** Kill every backend and compatibility probe this renderer started, and refuse new ones. */
  shutdown(): void {
    this.closed = true
    this.processes.killAll()
  }

  /**
   * The compatibility scan's way in, not on `IRenderer` since only this backend
   * can be scanned. Runs `wallpaperPath` in a 1×1 window for up to five
   * seconds and hands back what it wrote to stderr. `undefined` when the app
   * quits during the probe, so a quit marks nothing broken. The probe's
   * backend dies with it, however it ends.
   */
  readonly probe = Effect.fnUntraced(
    function* (
      this: WallpaperEngineRenderer,
      wallpaperPath: string,
    ): Effect.fn.Return<ProbeResult | undefined, string, Scope.Scope> {
      if (this.closed) return undefined
      let stderr = ''
      // How the backend ended, and when its output is all read. Both are wired
      // up as it spawns, so neither event can be missed
      const ended = Deferred.makeUnsafe<'killed' | 'exited' | 'error'>()
      const drained = Deferred.makeUnsafe<void>()
      const spawn = Effect.try({
        try: () => {
          const proc = this.processes.spawn(probeArgs(wallpaperPath), {
            stdio: ['ignore', 'ignore', 'pipe'],
            onExit: ({ killed }) =>
              Deferred.doneUnsafe(ended, Exit.succeed(killed ? 'killed' : 'exited')),
          })
          proc.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString()
          })
          // 'exit' can come before the last of stderr is read; 'close' comes after it
          proc.once('close', () => Deferred.doneUnsafe(drained, Exit.void))
          proc.on('error', () => Deferred.doneUnsafe(ended, Exit.succeed('error')))
          return proc
        },
        catch: (error) => (error instanceof Error ? error.message : ''),
      })
      yield* Effect.acquireRelease(spawn, (proc) => Effect.sync(() => this.processes.kill(proc)))

      const outcome = yield* Deferred.await(ended).pipe(Effect.timeoutOption(PROBE_TIMEOUT_MS))
      // Still running after five seconds: what it wrote is the verdict
      if (Option.isNone(outcome)) return { stderr, exitedEarly: false }
      if (outcome.value === 'killed') return undefined
      if (outcome.value === 'exited') {
        yield* Deferred.await(drained).pipe(Effect.timeoutOption(PROBE_DRAIN_MS))
      }
      return { stderr, exitedEarly: true }
    },
    // A backend that cannot be spawned at all says why in place of its stderr
    Effect.catch((stderr) => Effect.succeed({ stderr, exitedEarly: true })),
    Effect.scoped,
  )

  // ── Private ────────────────────────────────────────────────────────────

  /**
   * Spawn the backend showing `item` on `screens`, as a resource of the start,
   * so it dies with a start that fails. A playlist that is gone shows the
   * wallpaper it started on. A wallpaper that dies within a moment is
   * `ExitedEarly`. Anything unexpected fails the start with its message.
   */
  private readonly launch = Effect.fnUntraced(
    function* (
      this: WallpaperEngineRenderer,
      screens: string[],
      item: ScreenItem,
      onExit: OnExit,
    ): Effect.fn.Return<Launch, StartError, Scope.Scope> {
      const playlist = item.playlistId
        ? yield* this.deps.playlist.getPlaylist({ id: item.playlistId })
        : null
      if (playlist) return yield* this.launchPlaylist(screens, playlist.id, onExit)

      const folder = yield* wallpaperPathOf(this.deps, item.wallpaperId)
      if (folder === null) {
        return yield* new StartFailed({ message: 'This wallpaper is not in the library' })
      }
      const launch = yield* this.launchWallpaper(screens, item.wallpaperId, folder, onExit)
      if (!(yield* exitedEarly(launch.proc))) return launch
      if (this.closed) return yield* quitting()
      return yield* new ExitedEarly({})
    },
    Effect.catchDefect((defect) =>
      Effect.fail(
        new StartFailed({
          message: defect instanceof Error ? defect.message : 'Failed to start the backend',
        }),
      ),
    ),
  )

  /** Spawn a backend showing the wallpaper in `folder` on `screens`, with the settings, its overrides and the assets folder. */
  private readonly launchWallpaper = Effect.fnUntraced(function* (
    this: WallpaperEngineRenderer,
    screens: string[],
    wallpaperId: WallpaperKey,
    folder: string,
    onExit: OnExit,
  ): Effect.fn.Return<Launch, StartFailed, Scope.Scope> {
    const settings = yield* this.deps.settings.loadSettings
    const options = startOptions(settings, folder, screens)
    const overrides = yield* overridesOf(this.deps, wallpaperId)
    const assetsDir =
      settings.assetsDir ?? (yield* this.deps.playlist.resolveWallpaperEngineAssetsDir())
    const args = wallpaperArgs(screens, options, engineArgs(options, overrides, assetsDir))
    return yield* this.spawn(screens, args, wallpaperId, onExit)
  })

  /**
   * Spawn a backend running playlist `playlistId` on `screens`. Its command line
   * comes from the playlist runner, as for the app's own playlist starts; the
   * runner writes Steam's config and hands it back, and the backend is spawned
   * here, as a resource of the start. The runner draws in one window when
   * window mode is on, so then only screen `'default'` can be asked for; other
   * screens fail rather than name screens it never draws. The compatibility
   * check watches it as the wallpaper the runner starts it on, which an edit of
   * the playlist can have changed since the screen was saved.
   */
  private readonly launchPlaylist = Effect.fnUntraced(function* (
    this: WallpaperEngineRenderer,
    screens: string[],
    playlistId: string,
    onExit: OnExit,
  ): Effect.fn.Return<Launch, StartError, Scope.Scope> {
    let command: { args: string[]; lead: WallpaperKey } | undefined
    const result = yield* this.deps.playlist.startProcess(
      playlistId,
      screens,
      async (keys, args, _options, lead) => {
        if (keys.join('\n') !== screens.join('\n')) {
          throw new Error(
            `Window mode is on, so a playlist can only start on screen '${WINDOW_SCREEN}'`,
          )
        }
        command = { args, lead }
      },
    )
    if (result.success && command) {
      return yield* this.spawn(screens, command.args, command.lead, onExit)
    }
    const message = result.error ?? 'Failed to start the backend'
    if (message === BACKEND_NOT_INSTALLED_ERROR_MESSAGE) {
      return yield* new MissingBackend({ message })
    }
    return yield* new StartFailed({ message })
  })

  /**
   * Spawn the backend with `args` as a resource of the current scope, killed
   * when the start fails, wire its output to the debug log and the
   * compatibility check, and hold back `onExit` until `start` hands it out.
   * Fails once the app is quitting, since `shutdown` could no longer kill it.
   */
  private spawn(
    screens: string[],
    args: string[],
    wallpaperId: WallpaperKey,
    onExit: OnExit,
  ): Effect.Effect<Launch, StartFailed, Scope.Scope> {
    const launch = Effect.try({
      try: (): Launch => {
        if (this.closed) throw new Error(QUITTING_MESSAGE)
        const addLine = this.deps.debugLog.open(screens[0], `${BACKEND} ${args.join(' ')}`)
        let handedOut = false
        const proc = this.processes.spawn(args, {
          // stderr is always read, for the compatibility check
          stdio: addLine ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'],
          onExit: ({ killed }) => {
            if (handedOut && !killed && !this.closed) onExit(screens)
          },
        })
        this.deps.compatibility.monitorProcess(proc, wallpaperId)
        pipeOutput(proc, addLine)
        return {
          proc,
          handOut: () => {
            handedOut = true
          },
        }
      },
      catch: (error) =>
        new StartFailed({
          message: error instanceof Error ? error.message : 'Failed to start the backend',
        }),
    })
    return Effect.acquireRelease(launch, ({ proc }, exit) =>
      Exit.isSuccess(exit) ? Effect.void : this.processes.stop(proc),
    )
  }

  /** The session that stops, freezes and resumes `proc`, the backend drawing `screens`. */
  private session(proc: ChildProcess, screens: string[]): RenderSession {
    return {
      screens: [...screens],
      stop: this.processes.stop(proc),
      pause: this.processes.signal('SIGSTOP', proc),
      resume: this.processes.signal('SIGCONT', proc),
    }
  }
}
