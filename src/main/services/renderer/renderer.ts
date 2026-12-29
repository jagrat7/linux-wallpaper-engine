import type { ChildProcess } from 'node:child_process'
import { ENGINE } from '@wallpaperx/contracts/engine'
import {
  EngineUnavailable,
  ExitedEarly,
  StartFailed,
  type ProbeResult,
  type RenderSession,
  type StartError,
} from '@wallpaperx/contracts/renderer'
import {
  KIND_CAPABILITIES,
  WINDOW_SCREEN,
  type DebugInfo,
  type ScreenItem,
} from '@wallpaperx/contracts/wallpaper'
import { Context, Deferred, Effect, Exit, FiberSet, Layer, Option, type Scope } from 'effect'
import { CompatibilityService } from '../compatibility'
import { PlaylistService } from '../playlists/playlist'
import { ProviderService } from '../providers/provider'
import { SettingsService } from '../settings'
import { hostExecFileAsync } from '../../utils/host'
import { EngineDaemon } from './engine-daemon'
import {
  PROBE_DRAIN_MS,
  PROBE_TIMEOUT_MS,
  daemonSettings,
  engineArgs,
  formerSwaybgPattern,
  probeArgs,
  screenPatterns,
  showArgs,
  startOptions,
  wallpaperArgs,
} from './engine.utils'
import type { Launch, OnExit, RendererDeps } from './renderer.types'
import {
  BackendProcesses,
  QUITTING_MESSAGE,
  REPLACE_GRACE_MS,
  exitedEarly,
  killMatching,
  makeDebugLog,
  overridesOf,
  pipeOutput,
  quitting,
  savedPathOf,
  settingsFor,
  wallpaperPathOf,
} from './renderer.utils'

/**
 * Draws wallpapers of every kind with Lovely, the engine that ships inside the
 * app. On Wayland one daemon draws every screen (`EngineDaemon`). On X11 and in
 * window mode each start gets a process of its own. An item names its wallpaper by
 * id, so each start finds its path in the library and reads the settings and the
 * wallpaper's overrides as they are then. Every process it started dies with its
 * layer, when the app quits. See docs/adr/0020-lovely-ships-with-the-app.md.
 */
export class RendererService extends Context.Service<
  RendererService,
  {
    /**
     * Show `item` on every screen in `screens`, or on none of them. Each screen
     * ends up in exactly one session. A screen can still have an earlier session:
     * it is drawn over, and the supervisor stops that one afterwards. Screen
     * `'default'` is window mode's one window. `onExit` is called with the screens
     * a backend drew when it dies by itself, never when the start fails, nor after `stop` or a quit.
     */
    start(request: {
      screens: string[]
      item: ScreenItem
      onExit: OnExit
    }): Effect.Effect<RenderSession[], StartError>

    /**
     * Kill what an earlier run left showing `item` on `screens`, such as after a
     * crash, also what an earlier version of the app drew it with. Only for screens
     * that have no session: a live backend on the same screen would die too.
     */
    clear(request: { screens: string[]; item: ScreenItem }): Effect.Effect<void>

    /**
     * The compatibility scan's way in: runs the Wallpaper Engine wallpaper in
     * `wallpaperPath` in a 1×1 window for up to five seconds and hands back what
     * it wrote to stderr. `undefined` when the app quits during the probe or the
     * engine does not run here, so neither marks a wallpaper broken.
     */
    probe(wallpaperPath: string): Effect.Effect<ProbeResult | undefined>

    /** The command and output of each screen's last start, kept in debug mode, for the debug panel. */
    readonly debugLog: {
      read(screen: string): DebugInfo | undefined
      clear(screen: string): void
    }
  }
>()('wallpaperx/RendererService') {
  static readonly layer = Layer.effect(
    RendererService,
    Effect.gen(function* () {
      const settings = yield* SettingsService
      const deps: RendererDeps = {
        compatibility: yield* CompatibilityService,
        playlist: yield* PlaylistService,
        provider: yield* ProviderService,
        settings,
        debugLog: makeDebugLog(settings),
        fork: yield* FiberSet.makeRuntime(),
      }
      const daemon = new EngineDaemon(deps)
      const processes = new BackendProcesses()
      let closed = false
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          closed = true
          daemon.shutdown()
          processes.killAll()
        }),
      )

      /**
       * Fails with what the engine says when it does not run here at all, such as with a
       * library missing, so that is never held against a wallpaper. Asked until it runs once.
       */
      let runs = false
      const engineRuns = Effect.suspend(() =>
        runs
          ? Effect.void
          : Effect.tryPromise({
              try: () => hostExecFileAsync(ENGINE.command, ['--version']),
              catch: (error) => {
                const { stderr, message } = error as Error & { stderr?: string }
                const said = stderr?.trim().split('\n').at(-1) || message
                return new EngineUnavailable({
                  message: `${ENGINE.label} could not start: ${said}`,
                })
              },
            }).pipe(
              Effect.map(() => {
                runs = true
              }),
            ),
      )

      const usesDaemon = (screens: readonly string[]) =>
        Boolean(process.env.WAYLAND_DISPLAY) && !screens.includes(WINDOW_SCREEN)

      /** How `item` plays on `screens` now: its path, the settings, its overrides and the assets folder. */
      const setupOf = Effect.fnUntraced(function* (screens: readonly string[], item: ScreenItem) {
        const path = yield* wallpaperPathOf(deps, item.wallpaperId)
        if (path === null) {
          return yield* new StartFailed({ message: 'This wallpaper is not in the library' })
        }
        const current = yield* settingsFor(deps, item)
        return {
          options: startOptions(current, path, screens),
          transition: current.wallpaperTransition,
          overrides: yield* overridesOf(deps, item.wallpaperId),
          assetsDir: current.assetsDir ?? (yield* deps.playlist.resolveWallpaperEngineAssetsDir()),
        }
      })

      const start = Effect.fnUntraced(function* ({
        screens,
        item,
        onExit,
      }: {
        screens: string[]
        item: ScreenItem
        onExit: OnExit
      }): Effect.fn.Return<RenderSession[], StartError, Scope.Scope> {
        if (closed) return yield* quitting()
        if (screens.length === 0) return yield* new StartFailed({ message: 'No screens given' })
        const { options, transition, overrides, assetsDir } = yield* setupOf(screens, item)
        // Each start's own, which tells it apart on a screen a later one takes over
        const lost: OnExit = (gone) => onExit(gone)

        if (usesDaemon(screens)) {
          return yield* daemon.show({
            screens,
            item,
            args: showArgs(options, overrides),
            settings: daemonSettings(options, assetsDir, transition),
            onExit: lost,
          })
        }

        yield* engineRuns
        const args = wallpaperArgs(screens, options, engineArgs(options, overrides, assetsDir))
        const launch = yield* spawn(screens, args, item, lost)
        const died = yield* exitedEarly(launch.proc)
        // The quit killed it while it started
        if (closed) return yield* quitting()
        if (died) return yield* new ExitedEarly({})
        launch.handOut()
        return [session(launch.proc, screens)]
      }, Effect.scoped)

      /**
       * Spawn the engine with `args` as a resource of the current scope, killed when
       * the start fails, and hold back `onExit` until `start` hands it out.
       */
      const spawn = (screens: string[], args: string[], item: ScreenItem, onExit: OnExit) =>
        Effect.acquireRelease(
          Effect.try({
            try: (): Launch => {
              if (closed) throw new Error(QUITTING_MESSAGE)
              const addLine = deps.debugLog.open(screens[0], `${ENGINE.command} ${args.join(' ')}`)
              let handedOut = false
              const proc = processes.spawn(args, {
                // stderr is always read, for the compatibility check
                stdio: addLine ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'],
                onExit: ({ killed }) => {
                  if (handedOut && !killed && !closed) onExit(screens)
                },
              })
              if (KIND_CAPABILITIES[item.kind].compatibility) {
                deps.compatibility.monitorProcess(proc, item.wallpaperId)
              }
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
                message: error instanceof Error ? error.message : `Failed to start ${ENGINE.label}`,
              }),
          }),
          ({ proc }, exit) => (Exit.isSuccess(exit) ? Effect.void : processes.stop(proc)),
        )

      /** The session that stops, freezes and resumes `proc`, the process drawing `screens`. */
      const session = (proc: ChildProcess, screens: string[]): RenderSession => ({
        screens: [...screens],
        stop: processes.stop(proc),
        pause: processes.signal('SIGSTOP', proc),
        resume: processes.signal('SIGCONT', proc),
      })

      const clear = Effect.fnUntraced(function* ({
        screens,
        item,
      }: {
        screens: string[]
        item: ScreenItem
      }) {
        if (usesDaemon(screens)) yield* daemon.clear
        // The window has no screen in its command line, so it is found by what it shows: the
        // wallpaper, or the playlist's name when a release before native playlists started it
        const playlist =
          screens.includes(WINDOW_SCREEN) && item.playlistId
            ? (yield* deps.playlist.getPlaylist({ id: item.playlistId }))?.name
            : undefined
        const saved = (yield* savedPathOf(deps, item.wallpaperId)) ?? undefined
        const patterns = screens.flatMap((screen) => [
          ...screenPatterns(screen, { playlist, backgroundId: saved }),
          ...(item.kind === 'image' && saved ? [formerSwaybgPattern(screen, saved)] : []),
        ])
        // Give the compositor a moment to drop the killed backend's surface
        if (yield* killMatching(patterns)) yield* Effect.sleep(REPLACE_GRACE_MS)
      })

      const probe = Effect.fnUntraced(function* (
        wallpaperPath: string,
      ): Effect.fn.Return<ProbeResult | undefined, never, Scope.Scope> {
        if (Exit.isFailure(yield* Effect.exit(engineRuns)) || closed) return undefined
        let stderr = ''
        // How the backend ended, and when its output is all read. Both are wired
        // up as it spawns, so neither event can be missed
        const ended = Deferred.makeUnsafe<{ killed: boolean }>()
        const drained = Deferred.makeUnsafe<void>()
        const spawned = Effect.sync(() => {
          const proc = processes.spawn(probeArgs(wallpaperPath), {
            stdio: ['ignore', 'ignore', 'pipe'],
            onExit: ({ killed }) => Deferred.doneUnsafe(ended, Exit.succeed({ killed })),
          })
          proc.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString()
          })
          // 'exit' can come before the last of stderr is read; 'close' comes after it
          proc.once('close', () => Deferred.doneUnsafe(drained, Exit.void))
          return proc
        })
        yield* Effect.acquireRelease(spawned, (proc) => Effect.sync(() => processes.kill(proc)))

        const outcome = yield* Deferred.await(ended).pipe(Effect.timeoutOption(PROBE_TIMEOUT_MS))
        // Still running after five seconds: what it wrote is the verdict
        if (Option.isNone(outcome)) return { stderr, exitedEarly: false }
        if (outcome.value.killed) return undefined
        yield* Deferred.await(drained).pipe(Effect.timeoutOption(PROBE_DRAIN_MS))
        return { stderr, exitedEarly: true }
      }, Effect.scoped)

      return RendererService.of({ start, clear, probe, debugLog: deps.debugLog })
    }),
  )
}
